import type { FingerprintConfig } from '@solipaw/contracts'

type Proxy = FingerprintConfig['proxy']

/** 一批里没做成的一个：配置名和原因（原因是中文原文，显示时再翻译）。 */
export type BatchFailure = { name: string; message: string }

/** 同时最多 `limit` 个地跑完 `items`；`run` 自己处理失败，不抛出。 */
export async function eachLimit<Item>(
  items: readonly Item[],
  limit: number,
  run: (item: Item) => Promise<void>
) {
  let next = 0
  const worker = async () => {
    while (next < items.length) await run(items[next++]!)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

/**
 * 几个配置的代理（地址和账号）都一样时返回它，不一样时返回 `null`。都没有代理也算一样（`proxy` 为空）。
 * 都保存过密码时带上第一个的 `credentialId`：表单据此提示“留空沿用”，检测出口时用第一个配置的密码；
 * 保存时每个配置仍沿用自己的（见 `proxyFor`）。
 */
export function commonProxy(proxies: readonly Proxy[]): { proxy: Proxy } | null {
  const [first] = proxies
  const same = proxies.every(
    (proxy) => proxy?.server === first?.server && proxy?.username === first?.username
  )
  if (!same) return null
  if (!first) return { proxy: undefined }
  const { credentialId: _, ...proxy } = first
  const saved = Boolean(first.username) && proxies.every((item) => item?.credentialId)
  return { proxy: { ...proxy, ...(saved && { credentialId: first.credentialId! }) } }
}

/**
 * 改代理时一个配置自己的 `proxy`：有账号、没填新密码时沿用它自己保存的密码（服务器要求 `credentialId` 等于已保存的）；
 * 填了新密码由服务器换新的引用；没有账号时不带密码。
 */
export function proxyFor(saved: Proxy, next: Proxy, password: string): Proxy {
  if (!next) return undefined
  const { credentialId: _, ...proxy } = next
  const keep = proxy.username && !password ? saved?.credentialId : undefined
  return { ...proxy, ...(keep && { credentialId: keep }) }
}

type BrowserChoice = { id: string; name: string }

/** 配置管理的单开和批量打开共用一条队列。core 完成同步、Cookie 核验和标签恢复后才会返回。 */
export function createBrowserOpenQueue(
  open: (id: string) => Promise<void>,
  onChange: (ids: string[]) => void,
  signal: AbortSignal,
) {
  const pending = new Set<string>()
  let tail = Promise.resolve()
  return (profiles: readonly BrowserChoice[]): Promise<BatchFailure[]> => {
    const added = profiles.filter(({ id }) => {
      if (signal.aborted || pending.has(id)) return false
      pending.add(id)
      return true
    })
    if (!added.length) return Promise.resolve([])
    onChange([...pending])
    const failures: BatchFailure[] = []
    tail = tail.then(async () => {
      for (const { id, name } of added) {
        if (signal.aborted) break
        try {
          await open(id)
        } catch (cause) {
          failures.push({ name, message: cause instanceof Error ? cause.message : '本机服务暂时不可用' })
        } finally {
          pending.delete(id)
          if (!signal.aborted) onChange([...pending])
        }
      }
    })
    return tail.then(() => signal.aborted ? [] : failures)
  }
}
