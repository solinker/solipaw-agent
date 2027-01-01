import { z } from 'zod'
import { fingerprintProxyExitRecordSchema, fingerprintProxyServerSchema } from './fingerprint.js'

/**
 * 代理配置（docs/proxy-pool-design.md）：按账号存在服务器的代理，配置引用其中一个，或引用一个分组、启动时在组里挑能用的。
 * 两类代理：
 * - 内核原生的 HTTP、HTTPS、SOCKS4、SOCKS5：地址、账号、密码直接交给内核。
 * - 节点（Shadowsocks、VMess、VLESS、Trojan、Hysteria2、TUIC 等，来自分享链接、Clash 配置或订阅）：内容是 mihomo 的一个
 *   `proxies` 条目，启动时 core 在本机起 mihomo，把它转成本机的 SOCKS5 交给内核。
 * 任何代理都可以设一个前置代理（池里的另一个代理）组成链式代理：浏览器 → 前置代理 → 这个代理 → 网站。有前置代理时也经 mihomo。
 * 密码、节点内容、订阅地址都由服务器加密保存，明文只给桌面端。
 */
export const MAX_POOL_PROXIES = 2000
/** 一次批量导入最多几条。 */
export const MAX_POOL_IMPORT = 500
/** 一个账号最多几个订阅。 */
export const MAX_POOL_SOURCES = 50
/** 链式代理最多几层（包括自己）。 */
export const MAX_POOL_CHAIN = 4
/** 按分组挑代理时，多久以内的检测结果算数；更早的和没测过的一样，排在通过的后面。列表上超过它的结果显示成灰色。 */
export const POOL_CHECK_FRESH = 2 * 60 * 60_000

export const proxyPoolGroupSchema = z.string().trim().min(1, '请填写分组名').max(30, '分组名最多 30 个字')
export const proxyPoolNameSchema = z.string().trim().min(1).max(100)

/** 内核原生支持的类型：不经 mihomo（除非有前置代理）。 */
export const nativeProxyTypes = ['http', 'https', 'socks4', 'socks5'] as const
export type NativeProxyType = (typeof nativeProxyTypes)[number]
/** 经 mihomo 的节点类型，名称同 mihomo 的 `type`。 */
export const nodeProxyTypes = [
  'ss', 'ssr', 'vmess', 'vless', 'trojan', 'hysteria', 'hysteria2', 'tuic', 'anytls', 'wireguard', 'snell', 'mieru', 'ssh',
] as const
export type NodeProxyType = (typeof nodeProxyTypes)[number]
export const proxyPoolTypes = [...nativeProxyTypes, ...nodeProxyTypes] as const
export type ProxyPoolType = (typeof proxyPoolTypes)[number]
export const proxyPoolTypeSchema = z.enum(proxyPoolTypes)
export const isNativeProxyType = (type: string): type is NativeProxyType => (nativeProxyTypes as readonly string[]).includes(type)
/** 列表、选择框里显示的类型名。 */
export const proxyPoolTypeLabels: Record<ProxyPoolType, string> = {
  http: 'HTTP', https: 'HTTPS', socks4: 'SOCKS4', socks5: 'SOCKS5', ss: 'Shadowsocks', ssr: 'ShadowsocksR', vmess: 'VMess',
  vless: 'VLESS', trojan: 'Trojan', hysteria: 'Hysteria', hysteria2: 'Hysteria2', tuic: 'TUIC', anytls: 'AnyTLS',
  wireguard: 'WireGuard', snell: 'Snell', mieru: 'Mieru', ssh: 'SSH',
}

/**
 * 节点：mihomo `proxies` 里的一条（不含 `name`，名称在代理上）。字段由 mihomo 解释，这里只检查类型、服务器和端口，
 * 以及总大小。
 */
export const proxyNodeSchema = z
  .record(z.string(), z.unknown())
  .refine((node) => typeof node.type === 'string' && (nodeProxyTypes as readonly string[]).includes(node.type), '不支持的节点类型')
  .refine((node) => typeof node.server === 'string' && node.server.trim().length > 0 && node.server.length <= 253, '节点缺少服务器地址')
  .refine((node) => {
    const port = Number(node.port)
    return Number.isInteger(port) && port >= 1 && port <= 65535
  }, '节点端口无效')
  .refine((node) => !('name' in node) && JSON.stringify(node).length <= 16_000, '节点内容过长')
export type ProxyNode = z.infer<typeof proxyNodeSchema>

export const nativeProxyConnectionSchema = z.strictObject({
  kind: z.literal('native'),
  server: fingerprintProxyServerSchema,
  username: z.string().min(1).max(255).optional(),
  password: z.string().min(1).max(255).optional(),
})

/** 代理怎么连：原生代理是地址加账号密码，节点是 mihomo 的条目。 */
export const proxyConnectionSchema = z.discriminatedUnion('kind', [
  nativeProxyConnectionSchema,
  z.strictObject({ kind: z.literal('node'), node: proxyNodeSchema }),
])
export type ProxyConnection = z.infer<typeof proxyConnectionSchema>

/** 列表上显示的地址：`类型://主机:端口`（节点也是，主机是 IPv6 时带方括号）。 */
export const proxyPoolServerSchema = z
  .string()
  .max(300)
  .regex(new RegExp(`^(${proxyPoolTypes.join('|')})://(\\[[0-9a-fA-F:.]+\\]|[^\\s:/\\[\\]]+):\\d{1,5}$`))
/** 节点在列表上的地址。 */
export function nodeServer(node: ProxyNode) {
  const host = String(node.server).trim()
  return `${String(node.type)}://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${Number(node.port)}`
}
export function connectionServer(connection: ProxyConnection) {
  return connection.kind === 'native' ? connection.server : nodeServer(connection.node)
}
export function connectionType(connection: ProxyConnection): ProxyPoolType {
  return connection.kind === 'native'
    ? (connection.server.slice(0, connection.server.indexOf(':')) as NativeProxyType)
    : (connection.node.type as NodeProxyType)
}

/** 一次连通检测：经代理请求一个检测地址，`latencyMs` 是从连代理到收到响应的时间。 */
export const proxyPoolCheckSchema = z.strictObject({
  ok: z.boolean(),
  latencyMs: z.number().int().nonnegative().optional(),
  /** 没通过的原因，给用户看的话。 */
  error: z.string().max(300).optional(),
  checkedAt: z.number().int(),
})
export type ProxyPoolCheck = z.infer<typeof proxyPoolCheckSchema>

/** 出口 IP 的质量（第三方查询）：欺诈分 0–100 越低越好，住宅 IP 还是机房 IP，广播 IP（同一 IP 段在多地出现）。 */
export const proxyPoolQualitySchema = z.strictObject({
  ip: z.string().min(1).max(64),
  fraudScore: z.number().int().min(0).max(100),
  residential: z.boolean(),
  broadcast: z.boolean(),
  asn: z.number().int().nonnegative().optional(),
  org: z.string().max(200).optional(),
  checkedAt: z.number().int(),
})
export type ProxyPoolQuality = z.infer<typeof proxyPoolQualitySchema>

export const proxyPoolEntrySchema = z.strictObject({
  id: z.uuid(),
  name: proxyPoolNameSchema,
  group: proxyPoolGroupSchema.nullable(),
  type: proxyPoolTypeSchema,
  server: proxyPoolServerSchema,
  /** 原生代理的账号。 */
  username: z.string().min(1).max(255).optional(),
  /** 服务器上加密内容（原生代理的密码、节点的配置）的引用：内容变了换新 id。修改时带上它表示沿用。 */
  credentialId: z.uuid().optional(),
  remark: z.string().trim().max(500).optional(),
  /** 前置代理：先经它再连这个代理。 */
  upstreamId: z.uuid().nullable(),
  /** 来自哪个订阅；`missing` 是最近一次更新时订阅里已经没有它。 */
  source: z.strictObject({ id: z.uuid(), missing: z.boolean() }).nullable(),
  createdAt: z.number().int(),
  check: proxyPoolCheckSchema.nullable(),
  quality: proxyPoolQualitySchema.nullable(),
  /** 上次查到的出口，和配置的“检测出口”共用一条记录（按地址加账号或节点内容）。 */
  exit: fingerprintProxyExitRecordSchema.nullable(),
  /** 直接引用它的配置数（引用分组的不算）。 */
  usedBy: z.number().int().nonnegative(),
  /** 把它当前置代理的代理数。 */
  chainedBy: z.number().int().nonnegative(),
})
export type ProxyPoolEntry = z.infer<typeof proxyPoolEntrySchema>
/** 要经 mihomo 才能用：节点，或有前置代理。 */
export const needsProxyCore = (entry: Pick<ProxyPoolEntry, 'type' | 'upstreamId'>) =>
  !isNativeProxyType(entry.type) || entry.upstreamId !== null

/** 订阅：按地址定时拉取节点，导入到一个分组；地址由服务器加密保存，列表只给主机名。 */
export const proxyPoolSourceSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(60),
  host: z.string().max(253),
  group: proxyPoolGroupSchema.nullable(),
  autoRefresh: z.boolean(),
  intervalMinutes: z.number().int().min(30).max(10_080),
  /** 拉取订阅时经过的代理（池里的）；null 为直连。 */
  fetchVia: z.uuid().nullable(),
  refreshedAt: z.number().int().nullable(),
  /** 最近一次更新失败的原因；成功后清掉。 */
  error: z.string().max(300).nullable(),
  count: z.number().int().nonnegative(),
  missing: z.number().int().nonnegative(),
})
export type ProxyPoolSource = z.infer<typeof proxyPoolSourceSchema>
/** 订阅到了该更新的时候：开着自动更新，从没更新过或过了间隔。失败的 30 分钟后再试。 */
export function sourceRefreshDue(source: Pick<ProxyPoolSource, 'autoRefresh' | 'intervalMinutes' | 'refreshedAt' | 'error'>, now: number, failedAt?: number) {
  if (!source.autoRefresh) return false
  if (failedAt !== undefined && now - failedAt < 30 * 60_000) return false
  return source.refreshedAt === null || now - source.refreshedAt >= source.intervalMinutes * 60_000
}

/** 配置怎样用代理配置：固定用其中一个，或用一个分组（启动时挑）。和 `config.proxy` 二选一。 */
export const proxyPoolRefSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('proxy'), id: z.uuid() }),
  z.strictObject({ kind: z.literal('group'), group: proxyPoolGroupSchema }),
])
export type ProxyPoolRef = z.infer<typeof proxyPoolRefSchema>

/** 配置列表里显示引用的是哪个代理：引用单个代理时是它的名称和地址，引用分组时只有分组名。 */
export const proxyPoolRefViewSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('proxy'), id: z.uuid(), name: z.string(), server: z.string(), check: proxyPoolCheckSchema.nullable() }),
  z.strictObject({ kind: z.literal('group'), group: z.string(), size: z.number().int().nonnegative() }),
])
export type ProxyPoolRefView = z.infer<typeof proxyPoolRefViewSchema>

/** 检测地址：http 或 https，返回 2xx 算通。 */
const checkTargetSchema = z.string().trim().max(300).refine((value) => {
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && Boolean(url.hostname) && !url.username && !url.password
  } catch {
    return false
  }
}, '检测地址要是 http 或 https 网址')
/**
 * 检测设置（这台电脑，core 的本机键值表）：定时检测的开关和间隔、同时测几个、每项的超时、连通检测的地址，以及查不查出口、
 * IP 质量（第三方）。
 */
export const proxyCheckSettingsSchema = z.strictObject({
  auto: z.boolean(),
  okIntervalMinutes: z.number().int().min(5).max(1440),
  failedIntervalMinutes: z.number().int().min(1).max(1440),
  concurrency: z.number().int().min(1).max(20),
  timeoutSeconds: z.number().int().min(3).max(60),
  /** 连通和延迟：同时请求这些地址，取先回来的。 */
  targets: z.array(checkTargetSchema).min(1, '至少要有一个检测地址').max(5),
  exit: z.boolean(),
  quality: z.boolean(),
})
export type ProxyCheckSettings = z.infer<typeof proxyCheckSettingsSchema>
export const defaultProxyCheckSettings: ProxyCheckSettings = {
  auto: true,
  okIntervalMinutes: 30,
  failedIntervalMinutes: 10,
  concurrency: 5,
  timeoutSeconds: 10,
  targets: ['https://cp.cloudflare.com/generate_204', 'https://www.gstatic.com/generate_204'],
  exit: true,
  quality: true,
}

/**
 * 按分组启动时的尝试顺序：最近通过检测的按延迟从低到高，其次没测过或结果已旧的（按名称），最近没通过的放最后。
 * 启动时依次再测一遍，第一个连得通的就用。
 */
export function rankPoolProxies<T extends Pick<ProxyPoolEntry, 'name' | 'check'>>(entries: readonly T[], now: number): T[] {
  const tier = (entry: T) => {
    const check = entry.check
    if (!check || now - check.checkedAt > POOL_CHECK_FRESH) return 1
    return check.ok ? 0 : 2
  }
  return [...entries].sort((a, b) =>
    tier(a) - tier(b) ||
    (tier(a) === 0 ? (a.check!.latencyMs ?? 0) - (b.check!.latencyMs ?? 0) : 0) ||
    a.name.localeCompare(b.name))
}

/** 到了该重测的时候：没测过，或通过的、没通过的各自过了检测设置里的间隔。 */
export function poolCheckDue(
  check: ProxyPoolCheck | null,
  now: number,
  settings: Pick<ProxyCheckSettings, 'okIntervalMinutes' | 'failedIntervalMinutes'> = defaultProxyCheckSettings,
) {
  if (!check) return true
  return now - check.checkedAt >= (check.ok ? settings.okIntervalMinutes : settings.failedIntervalMinutes) * 60_000
}

/** 设前置代理会不会成环、超过层数：`upstreams` 是每个代理现在的前置代理。 */
export function chainProblem(id: string | undefined, upstreamId: string | null, upstreams: ReadonlyMap<string, string | null>) {
  if (!upstreamId) return null
  if (upstreamId === id) return '不能把自己设为前置代理'
  let depth = 2
  for (let current = upstreams.get(upstreamId) ?? null; current; current = upstreams.get(current) ?? null) {
    if (current === id) return '前置代理不能形成循环'
    if (++depth > MAX_POOL_CHAIN) break
  }
  if (!upstreams.has(upstreamId)) return '前置代理已不在代理配置中'
  return depth > MAX_POOL_CHAIN ? `链式代理最多 ${MAX_POOL_CHAIN} 层` : null
}

const pastedSchemes: Record<string, NativeProxyType> = {
  http: 'http',
  https: 'https',
  socks4: 'socks4',
  socks4a: 'socks4',
  socks5: 'socks5',
  socks5h: 'socks5',
  socks: 'socks5',
}
const decode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
export type PastedProxy = { scheme?: NativeProxyType; host: string; port: string; username?: string; password?: string }
/**
 * 一整串原生代理：卖家常给的 `主机:端口:账号:密码`，或 `socks5://账号:密码@主机:端口`（类型、账号、端口都可省）。
 * 只有主机、或者认不出来时返回空。IPv6 主机要写方括号。
 */
export function parseProxyText(text: string): PastedProxy | null {
  const value = text.trim()
  const colon = /^([^:@/\s[\]]+):(\d{1,5}):([^:\s]+):(\S+)$/.exec(value)
  if (colon) return { host: colon[1]!, port: colon[2]!, username: colon[3]!, password: colon[4]! }
  const url = /^(?:([a-z][a-z0-9]*):\/\/)?(?:([^:@/\s]+)(?::([^@/\s]*))?@)?(\[[0-9a-f:.]+\]|[^:@/\s[\]]+)(?::(\d{1,5}))?\/?$/i.exec(value)
  if (!url) return null
  const [, scheme, username, password, host, port] = url
  const known = scheme ? pastedSchemes[scheme.toLowerCase()] : undefined
  if ((scheme && !known) || (!scheme && !username && !port)) return null
  return {
    ...(known && { scheme: known }),
    host: host!,
    port: port ?? '',
    ...(username && { username: decode(username) }),
    ...(password && { password: decode(password) }),
  }
}

/** 一行原生代理换成连接；不对时返回原因。 */
export function nativeConnectionOf(pasted: PastedProxy, scheme: NativeProxyType): ProxyConnection | string {
  if (!pasted.port) return '缺少端口'
  const server = `${pasted.scheme ?? scheme}://${pasted.host}:${pasted.port}`
  if (!fingerprintProxyServerSchema.safeParse(server).success) return '代理地址无效'
  const withAccount = pasted.username !== undefined && !server.startsWith('socks4:')
  if (pasted.username !== undefined && !withAccount) return 'SOCKS4 代理不支持账号密码'
  if (withAccount && !pasted.password) return '有账号时要写密码'
  return { kind: 'native', server, ...(withAccount && { username: pasted.username!, password: pasted.password! }) }
}

/** 连接的去重键：原生代理是地址加账号（同 `fingerprintProxyExitKey`），节点是类型、地址和整个内容。 */
export function connectionKey(connection: ProxyConnection) {
  if (connection.kind === 'native') return `${connection.server}#${connection.username ?? ''}`
  const sorted = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(sorted)
      : value && typeof value === 'object'
        ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted((value as Record<string, unknown>)[key])]))
        : value
  return `${nodeServer(connection.node)}#${JSON.stringify(sorted(connection.node))}`
}

export type ProxyImportItem = { name?: string; connection: ProxyConnection }
export type ProxyImportParse = {
  items: ProxyImportItem[]
  /** 认不出来的行或条目：`line` 从 1 起（Clash 配置里是第几个节点）。 */
  invalid: { line: number; text: string; message: string }[]
  /** 和前面某条完全一样的，只留第一条。 */
  duplicates: number
}

/** 没起名时的名称：主机加端口。 */
export function defaultPoolProxyName(server: string) {
  return server.replace(/^[a-z0-9]+:\/\//i, '')
}
