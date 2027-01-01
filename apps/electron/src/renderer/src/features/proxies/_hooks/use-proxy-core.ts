import { useCallback, useEffect, useState } from 'react'
import type { ProxyCoreState } from '@solipaw/api/desktop'
import { useCore } from '@/providers/desktop-provider'

/**
 * 这台电脑上代理内核（mihomo）的状态：下载中时每秒刷新一次进度。`install` 开始下载（已在下载时等同一次），失败时报错。
 */
export function useProxyCore() {
  const { client } = useCore()
  const [state, setState] = useState<ProxyCoreState | null>(null)
  const refresh = useCallback(async () => {
    if (!client) return
    setState(await client.browsers.proxyCore().catch(() => null))
  }, [client])
  useEffect(() => {
    void refresh()
  }, [refresh])
  useEffect(() => {
    if (state?.status !== 'downloading') return
    const timer = setInterval(() => void refresh(), 1000)
    return () => clearInterval(timer)
  }, [state?.status, refresh])
  const install = useCallback(async () => {
    if (!client) return
    const waiting = client.browsers.installProxyCore()
    // 进度由轮询读：先读一次，好让状态切到“下载中”。
    setTimeout(() => void refresh(), 300)
    try {
      await waiting
    } finally {
      await refresh()
    }
  }, [client, refresh])
  return { state, refresh, install }
}
