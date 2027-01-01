import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FingerprintExtensionListItem, FingerprintExtensionUsage } from '@solipaw/api'
import { useWorkspace } from '@/providers/desktop-provider'
import { groupExtensions } from '../_lib/extension-groups'

/** 账号的扩展和配置对它们的引用（工作空间数据），按 Chrome 扩展 ID 归成一组一行。 */
export function useExtensions(enabled: boolean) {
  const workspace = useWorkspace()
  const [data, setData] = useState<{ items: FingerprintExtensionListItem[]; usage: FingerprintExtensionUsage[] } | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const [items, usage] = await Promise.all([workspace.fingerprintExtensions.list(), workspace.fingerprintExtensions.usage()])
      setData({ items, usage })
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '服务器暂时不可用')
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    if (enabled) void reload()
  }, [enabled, reload])
  const groups = useMemo(() => (data ? groupExtensions(data.items, data.usage) : []), [data])
  return { groups, loaded: Boolean(data), loading, error, reload }
}
