import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import type { ChatCommand, ChatIndex } from '@solipaw/api/desktop'
import { useCore, useCoreQuery } from '@/providers/desktop-provider'
import { useFormErrorToast } from '@/hooks/use-error-toast'
import { ChatRuns } from './runs'

const empty: Pick<ChatIndex, 'groups' | 'drafts'> = { groups: [], drafts: [] }

function useChatIndex() {
  const { client } = useCore()
  const query = useCoreQuery(core => core.chat.list())
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const report = useFormErrorToast()

  async function change(command: ChatCommand) {
    if (!client || !query.data || pending.current) return null
    pending.current = true
    setBusy(true)
    try {
      const result = await client.chat.change({ scope: query.data.scope, command })
      query.mutate(() => result.index)
      return result.id
    } catch (cause) {
      report(cause instanceof Error ? cause.message : '保存失败')
      query.refresh()
      return null
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return {
    onIndex: (index: ChatIndex) => query.mutate(current => index.scope === current.scope ? index : current),
    groups: query.data?.groups ?? empty.groups,
    drafts: query.data?.drafts ?? empty.drafts,
    scope: query.data?.scope,
    error: query.error,
    refresh: query.refresh,
    busy,
    change,
  }
}

const Context = createContext<ReturnType<typeof useChatIndex> | null>(null)

export function ChatProvider({ children }: { children: ReactNode }) {
  const value = useChatIndex()
  return <Context.Provider value={value}><ChatRuns onIndex={value.onIndex}>{children}</ChatRuns></Context.Provider>
}

export function useChats() {
  const state = useContext(Context)
  if (!state) throw new Error('ChatProvider is required')
  return state
}
