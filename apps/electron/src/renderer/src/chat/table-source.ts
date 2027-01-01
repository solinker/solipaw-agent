import { useEffect, useState } from 'react'
import type { TaskTableSnapshot } from '@solipaw/api/desktop'
import { useCore } from '@/providers/desktop-provider'

export type Target = { id: string; scope: string; replyId: string }
export const unavailable = '表格已过期或已清除，请重新采集。'
type Loaded = { key: string; table?: TaskTableSnapshot; error?: string }

/** A late result from another reply or deduplication setting must never become the active table. */
export function useTableSource({ scope, id, replyId }: Target, unique: boolean) {
  const { client } = useCore()
  const [loaded, setLoaded] = useState<Loaded>()
  const key = JSON.stringify([scope, id, replyId, unique])
  useEffect(() => {
    setLoaded(undefined)
    if (!replyId) return
    let active = true
    let timer: number | undefined
    function expire() {
      if (active) setLoaded({ key, error: unavailable })
    }
    client.chat.taskTable({ scope, id, replyId, unique }).then(table => {
      if (!active) return
      if (!table || table.expiresAt <= Date.now()) return expire()
      setLoaded({ key, table })
      timer = window.setTimeout(expire, table.expiresAt - Date.now())
    }, () => {
      if (active) setLoaded({ key, error: '无法读取本机表格，请重新打开预览。' })
    })
    return () => { active = false; window.clearTimeout(timer) }
  }, [client, key, scope, id, replyId, unique])
  return loaded?.key === key ? loaded : undefined
}
