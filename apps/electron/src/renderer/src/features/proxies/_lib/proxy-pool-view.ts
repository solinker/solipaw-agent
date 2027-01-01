import { isNativeProxyType, POOL_CHECK_FRESH, proxyPoolTypeLabels, type ProxyPoolEntry, type ProxyPoolType } from '@solipaw/contracts'

/** 分组、来源筛选里“未分组”“手动添加”的值（分组名、订阅 id 不会是它）。 */
export const UNGROUPED = '\u0000'
export const MANUAL = '\u0000'
/** 状态筛选的一项；没有选时是全部。`missing` 是订阅里已经没有的。 */
export type ProxyStatusFilter = 'ok' | 'failed' | 'unchecked' | 'missing'
/** 类型筛选：原生代理、节点、链式代理。 */
export type ProxyKindFilter = 'native' | 'node' | 'chain'

/** 检测状态：最近通过、没通过、没测过或结果已旧（超过 `POOL_CHECK_FRESH` 的不再当真）。 */
export function proxyStatus(entry: Pick<ProxyPoolEntry, 'check'>, now: number): 'ok' | 'failed' | 'unchecked' {
  if (!entry.check) return 'unchecked'
  if (now - entry.check.checkedAt > POOL_CHECK_FRESH) return 'unchecked'
  return entry.check.ok ? 'ok' : 'failed'
}
export function proxyKind(entry: Pick<ProxyPoolEntry, 'type' | 'upstreamId'>): ProxyKindFilter {
  if (entry.upstreamId) return 'chain'
  return isNativeProxyType(entry.type) ? 'native' : 'node'
}

/** 多选：每项筛选各自没有选时是全部；选了几个就是其中任一（“或”），不同筛选之间是“且”。 */
export function filterProxies(
  entries: readonly ProxyPoolEntry[],
  { query, groups, statuses, kinds = [], sources = [], now }: {
    query: string; groups: readonly string[]; statuses: readonly ProxyStatusFilter[]; kinds?: readonly ProxyKindFilter[]
    sources?: readonly string[]; now: number
  },
) {
  const words = query.trim().toLowerCase()
  return entries.filter((entry) =>
    (!groups.length || groups.includes(entry.group ?? UNGROUPED)) &&
    (!statuses.length || statuses.includes(proxyStatus(entry, now)) || (statuses.includes('missing') && Boolean(entry.source?.missing))) &&
    (!kinds.length || kinds.includes(proxyKind(entry))) &&
    (!sources.length || sources.includes(entry.source?.id ?? MANUAL)) &&
    (!words || [entry.name, entry.server, entry.username, entry.remark, entry.exit?.ip, entry.quality?.ip]
      .some((value) => value?.toLowerCase().includes(words))))
}

/** 地址里的类型和主机端口，列表里分开显示。 */
export function splitServer(server: string) {
  const match = /^([a-z0-9]+):\/\/(.*)$/i.exec(server)
  if (!match) return { scheme: '', address: server }
  const type = match[1]!.toLowerCase() as ProxyPoolType
  return { scheme: proxyPoolTypeLabels[type] ?? match[1]!.toUpperCase(), address: match[2]! }
}

/** 欺诈分的档位：0–30 低、31–70 中、71 以上高（IPPure 的分法）。 */
export function fraudLevel(score: number): 'low' | 'medium' | 'high' {
  return score <= 30 ? 'low' : score <= 70 ? 'medium' : 'high'
}

/**
 * 能做 `id` 前置代理的：不是它自己，也不是把它当（直接或间接）前置的代理（会成环）。
 * 批量设置时 `ids` 里的都要排除。
 */
export function upstreamCandidates(entries: readonly ProxyPoolEntry[], ids: readonly string[]) {
  const upstream = new Map(entries.map((entry) => [entry.id, entry.upstreamId]))
  const blocked = new Set(ids)
  return entries.filter((entry) => {
    for (let current: string | null | undefined = entry.id, depth = 0; current && depth < 8; current = upstream.get(current), depth++)
      if (blocked.has(current)) return false
    return entry.type !== 'socks4'
  })
}
