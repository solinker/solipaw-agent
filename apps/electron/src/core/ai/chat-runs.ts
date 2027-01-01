import type { PluginPolicy } from '@solipaw/agent-core'
import type { AgentHost, TurnBinding } from '../agent/host'
import type { ChatEvent, ChatMessage, ChatSend } from '@solipaw/api/desktop'
import { markInterrupted, type LocalChats } from './conversations'
import { ModelRequestError, type ModelProviders } from './providers'

type Turn = ReturnType<LocalChats['begin']>
type Running = { bindings: Map<string, TurnBinding>; reply: ChatMessage; leave(): void; cancel(): void }
type Generate = ReturnType<ModelProviders['prepare']>

// Always include the new question. Add recent complete pairs without splitting an exchange.
// A provider receives only role + text, never profile data, user credentials or error details.
function contextMessages(messages: ChatMessage[]) {
  const latest = messages.at(-1)!
  const context = [latest]
  let remaining = 128_000 - latest.text.length
  for (let i = messages.length - 2; i > 0; i -= 2) {
    const answer = messages[i]
    const question = messages[i - 1]
    if (answer.status === 'error' || !answer.text) continue
    remaining -= question.text.length + answer.text.length
    if (remaining < 0) break
    context.unshift(question, answer)
  }
  return context.map(({ role, text }) => ({ role, text }))
}

/** One owner per in-flight reply. The lock spans all windows connected to this Core. */
export class ChatRuns {
  constructor(
    private readonly host?: AgentHost,
    private readonly clearResources?: (scope?: string, thread?: string) => void,
  ) {}

  private readonly active = new Map<string, Running>()

  current(scope: string, id: string) {
    return this.active.get(scope + ':' + id)
  }

  forget(scope: string, id: string) {
    this.current(scope, id)?.cancel()
    for (const plugin of this.host?.plugins ?? []) plugin.forget?.(scope, id)
    this.clearResources?.(scope, id)
  }

  stopAll() {
    for (const plugin of this.host?.plugins ?? []) plugin.reset?.()
    for (const job of this.active.values()) job.cancel()
    // Cancellation may checkpoint the final partial result. Release shared resources last.
    this.clearResources?.()
  }

  revoke(scope: string, pluginId: string) {
    for (const [key, job] of this.active)
      if (key.startsWith(scope + ':') && job.bindings.has(pluginId)) job.cancel()
  }

  start(chats: LocalChats, models: ModelProviders, input: ChatSend, signal: AbortSignal) {
    if (input.id && this.current(chats.scope, input.id)) throw new Error('本次回复仍在生成，请先停止。')
    signal.throwIfAborted()
    const last = input.recover && input.id ? chats.history(input.id).messages.at(-1) : undefined
    const selected = this.host?.select(input, last) ?? []
    if (input.recover && !selected.length) throw new Error('当前任务不支持核对。')
    const generate = models.prepare(chats.scope, input.selection, !!input.recover || selected.some(plugin => plugin.requiresTools))
    const turn = chats.begin(input)
    const key = chats.scope + ':' + turn.id
    const controller = new AbortController()
    const { reply, checkpoint } = turn
    const bindings = new Map<string, TurnBinding>()
    // Synchronous checkpoint and release on disconnect, workspace switch, application close or Stop.
    const finish = (status: 'complete' | 'stopped' | 'error', error?: string) => {
      if (reply.status !== 'streaming') return
      reply.status = status
      for (const binding of bindings.values()) binding.save?.()
      if (status !== 'complete') markInterrupted(reply)
      if (error) reply.error = error
      this.active.delete(key)
      signal.removeEventListener('abort', cancel)
      if (status !== 'complete') controller.abort()
      checkpoint()
    }
    const cancel = () => finish('stopped')
    let left = false
    const leave = () => {
      left = true
      if (reply.pluginIds?.length) cancel()
    }
    const start = (pluginId: string) => {
      if (left) cancel()
      controller.signal.throwIfAborted()
      // Persist the no-replay marker before any plugin can acquire a resource.
      reply.pluginIds = [...(reply.pluginIds ?? []), pluginId]
      reply.text = ''
      checkpoint()
    }
    // Factories are synchronous and inert. Only open() may acquire a resource.
    try {
      for (const definition of selected) {
        const binding = definition.create({ input, thread: turn.id, reply, cancel, checkpoint })
        if (binding.plugin.id !== definition.manifest.id || bindings.has(binding.plugin.id))
          throw new Error('插件注册信息不一致。')
        bindings.set(binding.plugin.id, binding)
      }
    } catch (error) {
      finish('error', '无法初始化本次对话的插件。')
      throw error
    }
    this.active.set(key, { reply, cancel, leave, bindings })
    signal.addEventListener('abort', cancel, { once: true })
    return this.stream(chats, turn, generate, controller.signal, finish, [...bindings.values()], this.host?.policy(chats.scope, selected, start))
  }

  private async *stream(
    chats: LocalChats, turn: Turn, generate: Generate, signal: AbortSignal,
    finish: (status: 'complete' | 'stopped' | 'error', error?: string) => void, bindings: TurnBinding[], policy?: PluginPolicy,
  ): AsyncGenerator<ChatEvent> {
    const { id, messages, reply, checkpoint } = turn
    const history = () => ({ messages: [...messages, { ...reply }], selection: reply.selection! })
    try {
      yield { type: 'start', id, index: chats.list(), history: history() }
      if (!signal.aborted) {
        let lastWrite = 0
        try {
          for await (const text of generate(contextMessages(messages), signal, bindings.map(binding => binding.plugin), policy)) {
            if (signal.aborted) break
            if (typeof text !== 'string') {
              let changed = false
              for (const binding of bindings) if (binding.save?.()) changed = true
              if (changed) checkpoint()
              yield text
              continue
            }
            if (!text) continue
            if (reply.text.length + text.length > 512_000) {
              finish('error', '回复过长，已停止生成。')
              break
            }
            reply.text += text
            if (Date.now() - lastWrite >= 400) {
              checkpoint()
              lastWrite = Date.now()
            }
            yield { type: 'delta', text }
          }
          if (!reply.text.trim()) finish('error', '模型没有返回文本，请重试。')
          else finish('complete')
        } catch (cause) {
          finish('error', cause instanceof ModelRequestError ? cause.message : '模型请求失败，请检查模型设置后重试。')
        }
      }
    } finally {
      finish('stopped')
    }
    yield { type: 'finish', history: history() }
  }
}
