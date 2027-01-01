import type { Agent } from '@earendil-works/pi-agent-core'
import type { AiModel, AiProtocol } from '@solipaw/contracts/ai-catalog'
import type { Api, Message, Model, StreamFunction, StreamOptions, TranscriptContext } from '@earendil-works/pi-ai'
import { TurnRegistry, type AgentPlugin, type PluginPolicy } from './plugins.js'

type Text = { role: 'user' | 'assistant'; text: string }

const baseTurns = 16
export const extraTurns = 8

function transcript(messages: Text[], model: Model<Api>): Message[] {
  return messages.map(({ role, text }) => {
    if (role === 'user') return { role, content: text, timestamp: Date.now() }
    return {
      role, api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
      content: [{ type: 'text', text }], stopReason: 'stop',
      usage: {
        input: 0, output: 0, totalTokens: 0, cacheRead: 0, cacheWrite: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    }
  })
}

export type PiInput<Progress> = {
  protocol: AiProtocol
  metadata?: AiModel
  baseURL: string
  modelId: string
  systemPrompt: string
  messages: Text[]
  signal: AbortSignal
  request: typeof fetch
  plugins?: readonly AgentPlugin<Progress>[]
  policy?: PluginPolicy
  invalidReply: () => Error
  limitReached: () => Error
  noProgress: () => Error
  containsSecret: (text: string) => boolean
}

// Keep the SDK and its model discriminator paired. No implicit provider registration or env credentials.
function adapter<A extends Api>(model: Model<A>, stream: StreamFunction<A>) {
  return { model, send: (context: TranscriptContext, options: StreamOptions) => stream(model, context, options) }
}

async function provider<Progress>(input: PiInput<Progress>) {
  const formats: ('text' | 'image')[] = input.metadata?.capabilities.includes('vision') ? ['text', 'image'] : ['text']
  const common = {
    id: input.modelId, name: input.modelId, provider: 'solipaw-custom', baseUrl: input.baseURL,
    reasoning: false, input: formats, contextWindow: input.metadata?.contextWindow ?? 128000,
    maxTokens: Math.min(8192, input.metadata?.maxOutput ?? 8192),
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }
  switch (input.protocol) {
    case 'anthropic-messages':
      return adapter<'anthropic-messages'>({ ...common, api: 'anthropic-messages',
        baseUrl: input.baseURL.replace(/\/v1$/, '') }, (await import('@earendil-works/pi-ai/api/anthropic-messages')).stream)
    case 'google-generative-ai':
      return adapter<'google-generative-ai'>({ ...common, api: 'google-generative-ai' },
        (await import('@earendil-works/pi-ai/api/google-generative-ai')).stream)
    case 'openai-responses':
      return adapter<'openai-responses'>({ ...common, api: 'openai-responses', compat: { supportsStrictMode: false } },
        (await import('@earendil-works/pi-ai/api/openai-responses')).stream)
    case 'openai-chat':
      return adapter<'openai-completions'>({ ...common, api: 'openai-completions',
        compat: { supportsStore: false, supportsDeveloperRole: false, supportsUsageInStreaming: false,
          supportsFinishReason: true, supportsStrictMode: false } },
        (await import('@earendil-works/pi-ai/api/openai-completions')).stream)
  }
}

// Each run owns a fresh registry. A failure in one close hook must not leak
// resources held by another plugin, or hide the primary execution failure.
export async function* runPi<Progress = never>(input: PiInput<Progress>) {
  const plugins = input.plugins?.slice() ?? []
  let closeError: PromiseRejectedResult | undefined
  try {
    const registry = new TurnRegistry<Progress>()
    input.signal.throwIfAborted()
    await registry.register(plugins, input.policy)
    yield* runTurn(input, registry)
  } finally {
    const results = await Promise.allSettled([...new Set(plugins)].map(async plugin => plugin.close?.()))
    closeError = results.find(result => result.status === 'rejected')
  }
  if (closeError) throw closeError.reason
}

// The host owns durable history. Tool output and intermediate messages live in Pi for one turn.
async function* runTurn<Progress>(input: PiInput<Progress>, registry: TurnRegistry<Progress>) {
  const [{ Agent }, { EventStream, createInitialSystemMessage, toToolDeclaration }, { model, send }] = await Promise.all([
    import('@earendil-works/pi-agent-core'), import('@earendil-works/pi-ai'),
    provider(input),
  ])
  const { messages } = input
  const consumer = new AbortController()
  const signal = AbortSignal.any([input.signal, consumer.signal])
  const output = new EventStream<string | Progress, void>(() => false, () => undefined)
  let failure: unknown
  let agent: Agent | undefined
  const abort = () => agent?.abort()
  signal.addEventListener('abort', abort, { once: true })
  async function execute() {
    signal.throwIfAborted()
    const maxTurns = () => baseTurns + (registry.extended ? extraTurns : 0)
    let openingError: unknown
    let turns = 0
    let toolCount = 0
    let limited = false
    let failures = 0
    const session = agent = new Agent({
      initialState: {
        model, systemPrompt: input.systemPrompt,
        messages: transcript(messages.slice(0, -1), model),
      },
      toolExecution: 'sequential',
      identity: { attribution: null },
      // The last HTTP boundary attaches credentials. Pi and its extensions never receive a key.
      streamFn: (_, context, options) => {
        const projected = registry.compact(context.messages, model.contextWindow, model.maxTokens, maxTurns() - turns + 1)
        return send({ ...context, messages: projected }, {
          apiKey: 'unused', fetch: input.request, signal: options?.signal, maxRetries: 0,
          cacheRetention: 'none', identity: { attribution: null },
          ...(input.metadata?.maxOutput && { maxTokens: model.maxTokens }),
        })
      },
      async prepareRequest({ context }) {
        await registry.prepare(maxTurns() - turns - 1)
        signal.throwIfAborted()
        toolCount = 0
        const { tools, prompt } = registry.request(input.systemPrompt, maxTurns() - turns)
        turns++
        // Replace our own prefix only. History consists solely of user/assistant pairs.
        const system = createInitialSystemMessage(prompt, tools.map(toToolDeclaration))
        const history = context.messages[0]?.role === 'system' ? context.messages.slice(1) : context.messages
        return { context: { ...context, tools, messages: system ? [system, ...history] : history } }
      },
      async beforeToolCall({ toolCall }) {
        const feedback = registry.feedback(toolCall.name)
        if (++toolCount > 1 || turns >= maxTurns() || input.containsSecret(JSON.stringify(toolCall.arguments)))
          return { block: true, reason: feedback?.blocked ?? 'Tool call blocked.' }
        try {
          const allowed = await registry.authorize(toolCall.name, signal, progress => output.push(progress),
            model.input.includes('image'), maxTurns() - turns)
          if (!allowed) return { block: true, reason: feedback?.unavailable ?? 'Tool unavailable.' }
        } catch (error) {
          openingError = error
          return { block: true, terminate: true, reason: feedback?.openingFailed ?? 'Tool activation failed.' }
        }
      },
      finishTurn({ toolResults }) {
        if (openingError) return { action: 'end' }
        failures = toolResults.length && toolResults.every(result => result.isError) ? failures + 1 : 0
        if (failures >= 3) return { action: 'end' }
        if (toolResults.length && (!input.plugins?.length || turns >= maxTurns())) {
          limited = !!input.plugins?.length
          return { action: 'end' }
        }
      },
    })
    session.subscribe(event => {
      if (!registry.verifiedReply && event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta')
        output.push(event.assistantMessageEvent.delta)
    })
    await session.prompt({ role: 'user', content: messages.at(-1)!.text, timestamp: Date.now() })
    signal.throwIfAborted()
    if (openingError) throw openingError
    if (limited) throw input.limitReached()
    if (failures >= 3) throw input.noProgress()
    const last = session.state.messages.at(-1)
    if (last?.role !== 'assistant' || !['stop', 'length'].includes(last.stopReason) ||
        !last.content.some(part => part.type === 'text' && part.text.trim())) throw input.invalidReply()
    // Verified turns withhold intermediate text until the plugin accepts the final state.
    if (registry.verifiedReply) {
      await registry.verify()
      signal.throwIfAborted()
      for (const part of last.content) if (part.type === 'text') output.push(part.text)
    }
  }
  const done = execute().catch(cause => { failure = cause }).finally(() => output.end())
  try {
    yield* output
    if (failure) throw failure
  } finally {
    consumer.abort()
    signal.removeEventListener('abort', abort)
    await done
  }
}
