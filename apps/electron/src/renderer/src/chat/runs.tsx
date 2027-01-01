import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { browserPluginId, type ChatEvent, type ChatHistory, type ChatIndex, type ChatSend } from '@solipaw/api/desktop'
import { useCore } from '@/providers/desktop-provider'
import { useFormErrorToast } from '@/hooks/use-error-toast'

type LiveProgress = { replyId: string } & Extract<ChatEvent, { progress: unknown }>
type RunState = {
  activity: Record<string, LiveProgress>
  histories: Record<string, ChatHistory>
  send(input: ChatSend): Promise<boolean>
  stop(scope: string, id: string): Promise<void>
}
const Runs = createContext<RunState | null>(null)
type Request = { scope: string; controller: AbortController; replyId?: string }

function updateReply(history: ChatHistory, text: string, error?: string): ChatHistory {
  const messages = history.messages.slice()
  const last = messages.at(-1)
  if (last?.role === 'assistant') {
    messages[messages.length - 1] = error
      ? { ...last, text: last.text + text, status: 'error', error }
      : { ...last, text: last.text + text }
  }
  return { ...history, messages }
}

/** Lives above the chat route. Opening the newly assigned id (or another thread) must not stop a run. */
export function ChatRuns({ children, onIndex }: { children: ReactNode; onIndex(index: ChatIndex): void }) {
  const { client } = useCore()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const report = useFormErrorToast()
  const active = useRef(new Map<string, Request>())
  const [activity, setActivity] = useState<Record<string, LiveProgress>>({})
  const [histories, setHistories] = useState<Record<string, ChatHistory>>({})

  useLayoutEffect(() => {
    const requests = active.current
    return () => {
      // Settings, sign-out or a new Core connection unmounts this workbench.
      // Stop the provider even if the upstream is still waiting for its first token.
      for (const [id, { scope, controller }] of requests) {
        if (id) void client.chat.stop({ scope, id }).catch(() => undefined)
        controller.abort()
      }
      requests.clear()
    }
  }, [client])

  // Browser approvals are only valid while that conversation is open. A newly created
  // thread gets its ID before navigation to /chat/:id. Ordinary text streams can run in the background.
  useLayoutEffect(() => {
    for (const [id, request] of active.current) {
      if (!request.replyId || pathname === '/chat/' + id) continue
      void client.chat.leave({ scope: request.scope, id, replyId: request.replyId }).catch(() => request.controller.abort())
    }
  }, [client, pathname])

  // Discard completed snapshots as soon as the reader leaves. SQLite owns the history.
  useEffect(() => {
    const done = Object.keys(histories).filter(id => pathname !== '/chat/' + id &&
      histories[id]?.messages.at(-1)?.status !== 'streaming')
    if (done.length) setHistories(previous => {
      const next = { ...previous }
      for (const id of done) if (next[id] === histories[id]) delete next[id]
      return next
    })
  }, [pathname, histories])

  async function send(input: ChatSend) {
    const source = window.location.hash
    let key = input.id ?? ''
    if (active.current.has(key)) return false
    const request: Request = { scope: input.scope, controller: new AbortController() }
    const { signal } = request.controller
    active.current.set(key, request)
    let history: ChatHistory | undefined
    let frame: number | undefined
    let pending = ''
    function publish(snapshot: ChatHistory) {
      const id = key
      history = snapshot
      setHistories(previous => ({ ...previous, [id]: snapshot }))
    }
    // Coalesce token bursts to a single render per frame. The final event always
    // replaces the buffer with the full persisted response, even in a hidden window.
    function flush() {
      frame = undefined
      if (!signal.aborted && history && pending) publish(updateReply(history, pending))
      pending = ''
    }
    try {
      const events = await client.chat.send(input, { signal })
      for await (const event of events) {
        if (signal.aborted) return Boolean(history)
        if (event.type === 'start') {
          active.current.delete(key)
          key = event.id
          active.current.set(key, request)
          onIndex(event.index)
          request.replyId = event.history.messages.at(-1)?.id
          if (request.replyId && window.location.hash !== source)
            void client.chat.leave({ scope: input.scope, id: key, replyId: request.replyId }).catch(() => request.controller.abort())
          publish(event.history)
          if (!input.id && window.location.hash === source) navigate('/chat/' + key, { replace: true })
        } else if ((event.type === 'plugin' || event.type === 'browser') && history) {
          const reply = history.messages.at(-1)
          if (reply?.role === 'assistant' && reply.status === 'streaming') {
            const pluginId = event.type === 'browser' ? browserPluginId : event.pluginId
            if (!reply.pluginIds?.includes(pluginId)) {
              pending = ''
              const pluginIds = [...(reply.pluginIds ?? []), pluginId]
              publish({ ...history, messages: [...history.messages.slice(0, -1), { ...reply, text: '', pluginIds }] })
            }
            const entry = { replyId: reply.id, ...event }
            setActivity(previous => ({ ...previous, [key]: entry }))
          }
        } else if (event.type === 'delta' && history) {
          pending += event.text
          frame ??= requestAnimationFrame(flush)
        } else if (event.type === 'finish') {
          pending = ''
          publish(event.history)
          return true
        }
      }
      throw new Error('回复中断，请重试。')
    } catch (cause) {
      if (signal.aborted) return Boolean(history)
      const message = cause instanceof Error ? cause.message : '回复中断，请重试。'
      if (!history) report(message)
      else publish(updateReply(history, pending, message))
      return Boolean(history)
    } finally {
      if (frame !== undefined) cancelAnimationFrame(frame)
      if (active.current.get(key) === request) {
        active.current.delete(key)
        setActivity(previous => {
          if (!previous[key]) return previous
          const next = { ...previous }
          delete next[key]
          return next
        })
      }
    }
  }

  async function stop(scope: string, id: string) {
    const request = active.current.get(id)
    try {
      await client.chat.stop({ scope, id })
      // A restored reader may only have the initial snapshot, with no event stream.
      if (!request) {
        const history = await client.chat.history({ scope, id })
        if (!active.current.has(id)) setHistories(previous => ({ ...previous, [id]: history }))
      }
    } catch {
      if (active.current.get(id) !== request) return
      request?.controller.abort()
      const message = '无法停止生成，请重新打开对话。'
      if (!request) report(message)
      else setHistories(previous => previous[id]
        ? { ...previous, [id]: updateReply(previous[id], '', message) }
        : previous)
    }
  }

  return <Runs.Provider value={{ histories, activity, send, stop }}>{children}</Runs.Provider>
}

export function useChatRuns() {
  const value = useContext(Runs)
  if (!value) throw new Error('ChatRuns is missing')
  return value
}
