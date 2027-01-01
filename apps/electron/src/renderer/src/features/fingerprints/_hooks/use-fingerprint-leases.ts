import { useAccount } from '@/providers/account-provider'
import { useEffect, useMemo, useReducer, useState } from 'react'
import { FINGERPRINT_LEASE_HEARTBEAT_MS, FINGERPRINT_LEASE_TTL_MS, type FingerprintLease } from '@solipaw/api'
import { useCore } from '@/providers/desktop-provider'
import { usePolling } from '@/hooks/use-polling'
import { useWorkspace } from '@/providers/desktop-provider'

const empty: ReadonlyMap<string, FingerprintLease> = new Map()

/** 先订阅再读当前页，避免首次读取和订阅之间漏掉其他设备的开关。 */
export function useFingerprintLeases(ids: readonly string[], enabled: boolean, refresh: string) {
  const workspace = useWorkspace()
  const { client, generation } = useCore()
  const [revision, reload] = useReducer((value: number) => value + 1, 0)
  const [leases, setLeases] = useState(empty)
  const idKey = useAccount().location === 'cloud' ? ids.join(',') : ''
  const page = useMemo(() => enabled && client && idKey ? { client, ids: idKey.split(',') } : null,
    [enabled, client, generation, idKey])
  const [notice, setNotice] = useState<{ page: typeof page; connected: boolean } | null>(null)

  useEffect(() => {
    if (!page) return
    const controller = new AbortController()
    const { signal } = controller
    void (async () => {
      try {
        const changes = await page.client.browsers.leaseChanges({ ids: page.ids }, { signal })
        for await (const { connected } of changes) {
          if (signal.aborted) return
          setNotice({ page, connected })
        }
      } catch {
        // 订阅不可用时仍要读取首屏，并按心跳间隔校准。
      }
      if (!signal.aborted) setNotice({ page, connected: false })
    })()
    return () => controller.abort()
  }, [page])

  // 在线时只需低频校准漏通知和异常退出造成的自然过期。断线时按原心跳间隔读取。
  usePolling(reload, notice?.connected ? FINGERPRINT_LEASE_TTL_MS : FINGERPRINT_LEASE_HEARTBEAT_MS, !!page)

  useEffect(() => {
    if (!page || notice?.page !== page) return setLeases(empty)
    const controller = new AbortController()
    const { signal } = controller
    const load = async () => {
      const { deviceId } = await page.client.account.deviceId(undefined, { signal })
      if (signal.aborted) return
      if (!deviceId) return setLeases(empty)
      const found = await workspace.fingerprintLeases.list({ ids: page.ids }, { signal })
      if (!signal.aborted) setLeases(new Map(found.filter((lease) => lease.deviceId !== deviceId).map((lease) => [lease.id, lease])))
    }
    // 暂时读不到时保留上次结果，下一次通知、校准或回到前台时重试。
    void load().catch(() => undefined)
    return () => controller.abort()
  }, [page, notice, refresh, revision])

  return leases
}
