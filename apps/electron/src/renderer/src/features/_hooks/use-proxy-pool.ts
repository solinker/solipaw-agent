import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ProxyPoolEntry, ProxyPoolSource } from '@solipaw/contracts'
import { useWorkspace } from '@/providers/desktop-provider'

/**
 * 账号的代理配置（工作空间数据，docs/proxy-pool-design.md）：代理管理页和配置编辑器里选代理共用。
 * `groups` 是用到的分组名，按名称排序；`sources` 是订阅（`withSources` 时才读）。
 */
export function useProxyPool(enabled = true, withSources = false) {
  const workspace = useWorkspace()
  const [entries, setEntries] = useState<ProxyPoolEntry[] | null>(null)
  const [sources, setSources] = useState<ProxyPoolSource[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const [list, subscriptions] = await Promise.all([
        workspace.proxyPool.list(),
        withSources ? workspace.proxyPool.sources.list() : Promise.resolve(null),
      ])
      setEntries(list)
      if (subscriptions) setSources(subscriptions)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '服务器暂时不可用')
    } finally {
      setLoading(false)
    }
  }, [withSources])
  useEffect(() => {
    if (enabled) void reload()
  }, [enabled, reload])
  const groups = useMemo(
    () => [...new Set((entries ?? []).flatMap((entry) => (entry.group ? [entry.group] : [])))].sort((a, b) => a.localeCompare(b)),
    [entries],
  )
  return { entries: entries ?? [], sources, groups, loaded: Boolean(entries), loading, error, reload }
}
export type ProxyPoolState = ReturnType<typeof useProxyPool>
