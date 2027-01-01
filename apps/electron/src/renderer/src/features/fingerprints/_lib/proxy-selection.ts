import type { ProxyPoolRef } from '@solipaw/contracts'
import type { ProxyPoolState } from '../../_hooks/use-proxy-pool'

type PoolOptions = Pick<ProxyPoolState, 'loaded' | 'entries' | 'groups' | 'error'>

export function emptyProxySource(pool: ProxyPoolRef | undefined, proxies: PoolOptions) {
  if (!pool || !proxies.loaded || proxies.error) return
  const options = pool.kind === 'proxy' ? proxies.entries : proxies.groups
  return options.length ? undefined : pool.kind
}

/** 选了来源但尚未选择条目时，保留缺值的草稿。只有用户明确选回手动才移除引用。 */
export function proxySelectionProblem(pool: ProxyPoolRef | undefined, proxies: PoolOptions) {
  if (!pool) return
  if (!proxies.loaded)
    return proxies.error ? '代理配置读取失败，请重试' : '等待读取代理配置'
  if (pool.kind === 'proxy') {
    if (!pool.id) return '请选择代理'
    if (!proxies.entries.some((item) => item.id === pool.id)) return '代理已不在代理配置里'
  } else {
    if (!pool.group) return '请选择代理分组'
    if (!proxies.groups.includes(pool.group)) return '代理分组已不存在'
  }
}
