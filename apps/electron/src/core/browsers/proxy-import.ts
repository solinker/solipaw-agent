import { parse as parseYaml } from 'yaml'
import {
  connectionKey,
  nativeConnectionOf,
  nodeProxyTypes,
  parseProxyText,
  proxyNodeSchema,
  type NativeProxyType,
  type ProxyConnection,
  type ProxyImportItem,
  type ProxyImportParse,
  type ProxyNode,
} from '@solipaw/contracts'

/**
 * 导入代理：把用户粘贴的文本或订阅内容解析成代理。认得：
 * - Clash / mihomo 配置（YAML，取 `proxies`；也认只有一列节点的 YAML）；
 * - 每行一个：分享链接 `vmess://` `vless://` `trojan://` `ss://` `ssr://` `hysteria2://`（`hy2://`）`hysteria://` `tuic://`
 *   `anytls://`，原生代理 `socks5://…` `http://…`、`主机:端口:账号:密码`、`主机:端口`（没写类型的按 `scheme`），行尾 `#名称`；
 * - 整段 Base64（订阅常见），解码后再按上面两种认。
 * 节点转成 mihomo 的 `proxies` 条目，字段名照 mihomo 文档；不认得的参数不带。
 */

type Fields = Record<string, unknown>
const decodeText = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
/** 除了制表、换行以外的控制字符：文本里不会有，二进制解出来常有。 */
const isControl = (char: string) => {
  const code = char.charCodeAt(0)
  return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127
}
/** URL 安全的、不补等号的 Base64 都认；不是 Base64 时返回空。 */
export function decodeBase64(text: string): string | null {
  const compact = text.replace(/\s+/g, '')
  if (!compact || !/^[A-Za-z0-9+/_-]+=*$/.test(compact)) return null
  const normal = compact.replace(/-/g, '+').replace(/_/g, '/')
  const decoded = Buffer.from(normal.padEnd(Math.ceil(normal.length / 4) * 4, '='), 'base64').toString('utf8')
  // 解出来是乱码（不是 Base64 的普通文本碰巧只有这些字符）时不算。
  return decoded && !decoded.includes('\uFFFD') && ![...decoded].some(isControl) ? decoded : null
}
const bool = (value: string | null | undefined) => value === '1' || value === 'true'
const list = (value: string | null | undefined) => (value ? value.split(',').map((item) => item.trim()).filter(Boolean) : undefined)
/** 去掉值为空的字段，mihomo 会把空字符串当成有值。 */
function compact(fields: Fields): Fields {
  const result: Fields = {}
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) continue
    if (typeof value === 'object' && !Array.isArray(value)) {
      const inner = compact(value as Fields)
      if (Object.keys(inner).length) result[key] = inner
    } else result[key] = value
  }
  return result
}
const portOf = (value: unknown) => {
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口无效')
  return port
}
/** URL 的主机去掉 IPv6 的方括号。 */
const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, '')

/** ws / grpc / h2 / http 传输的参数（vless、trojan、vmess 共用）。 */
function transport(network: string | undefined, params: { path?: string | null; host?: string | null; serviceName?: string | null }): Fields {
  const path = params.path ? decodeText(params.path) : undefined
  const host = params.host ? decodeText(params.host) : undefined
  switch (network) {
    case 'ws':
    case 'httpupgrade':
      return { network: 'ws', 'ws-opts': { path, headers: host ? { Host: host } : undefined, 'v2ray-http-upgrade': network === 'httpupgrade' || undefined } }
    case 'grpc':
      return { network: 'grpc', 'grpc-opts': { 'grpc-service-name': params.serviceName ?? path } }
    case 'h2':
      return { network: 'h2', 'h2-opts': { path, host: host ? [host] : undefined } }
    case 'http':
      return { network: 'http', 'http-opts': { path: path ? [path] : undefined, headers: host ? { Host: [host] } : undefined } }
    case 'xhttp':
      return { network: 'xhttp', 'xhttp-opts': { path, host } }
    default:
      return {}
  }
}

function vmess(body: string): { name?: string; node: Fields } {
  const decoded = decodeBase64(body)
  if (!decoded) throw new Error('VMess 链接内容无效')
  const json = JSON.parse(decoded) as Record<string, string | number | undefined>
  const text = (key: string) => (json[key] === undefined ? undefined : String(json[key]))
  const network = text('net') || 'tcp'
  const tls = text('tls') === 'tls'
  return {
    ...(text('ps') && { name: text('ps') }),
    node: {
      type: 'vmess',
      server: text('add'),
      port: portOf(json.port),
      uuid: text('id'),
      alterId: Number(json.aid ?? 0) || 0,
      cipher: text('scy') || 'auto',
      tls: tls || undefined,
      servername: tls ? text('sni') || text('host') : undefined,
      alpn: list(text('alpn')),
      'client-fingerprint': text('fp'),
      'skip-cert-verify': bool(text('allowInsecure')) || undefined,
      ...(network === 'tcp' && text('type') === 'http'
        ? transport('http', { path: text('path'), host: text('host') })
        : transport(network, { path: text('path'), host: text('host'), serviceName: text('path') })),
    },
  }
}

function vless(url: URL): Fields {
  const q = url.searchParams
  const security = q.get('security')
  return {
    type: 'vless',
    server: hostOf(url),
    port: portOf(url.port),
    uuid: decodeText(url.username),
    flow: q.get('flow'),
    tls: security === 'tls' || security === 'reality' || undefined,
    servername: q.get('sni'),
    alpn: list(q.get('alpn')),
    'client-fingerprint': q.get('fp'),
    'skip-cert-verify': bool(q.get('allowInsecure') ?? q.get('insecure')) || undefined,
    'reality-opts': security === 'reality' ? { 'public-key': q.get('pbk'), 'short-id': q.get('sid') } : undefined,
    ...transport(q.get('type') ?? undefined, { path: q.get('path'), host: q.get('host'), serviceName: q.get('serviceName') }),
  }
}

function trojan(url: URL): Fields {
  const q = url.searchParams
  return {
    type: 'trojan',
    server: hostOf(url),
    port: portOf(url.port || 443),
    password: decodeText(url.username),
    sni: q.get('sni') ?? q.get('peer'),
    alpn: list(q.get('alpn')),
    'client-fingerprint': q.get('fp'),
    'skip-cert-verify': bool(q.get('allowInsecure') ?? q.get('insecure')) || undefined,
    ...transport(q.get('type') ?? undefined, { path: q.get('path'), host: q.get('host'), serviceName: q.get('serviceName') }),
  }
}

/** `ss://Base64(方法:密码)@主机:端口` 或整段 `ss://Base64(方法:密码@主机:端口)`；`plugin` 只认 obfs 和 v2ray-plugin。 */
function shadowsocks(raw: string): { name?: string; node: Fields } {
  const hash = raw.indexOf('#')
  const name = hash >= 0 ? decodeText(raw.slice(hash + 1)) : undefined
  let body = (hash >= 0 ? raw.slice(0, hash) : raw).slice('ss://'.length)
  const queryAt = body.indexOf('?')
  const query = new URLSearchParams(queryAt >= 0 ? body.slice(queryAt + 1) : '')
  body = (queryAt >= 0 ? body.slice(0, queryAt) : body).replace(/\/$/, '')
  if (!body.includes('@')) body = decodeBase64(body) ?? body
  const at = body.lastIndexOf('@')
  if (at < 0) throw new Error('Shadowsocks 链接格式无效')
  let user = decodeText(body.slice(0, at))
  if (!user.includes(':')) user = decodeBase64(user) ?? user
  const colon = user.indexOf(':')
  if (colon < 0) throw new Error('Shadowsocks 链接缺少加密方式或密码')
  const address = new URL(`proxy://${body.slice(at + 1)}`)
  const plugin = query.get('plugin')
  let pluginFields: Fields = {}
  if (plugin) {
    const [kind, ...options] = decodeText(plugin).split(';')
    const opts = Object.fromEntries(options.map((option) => {
      const equals = option.indexOf('=')
      return equals < 0 ? [option, 'true'] : [option.slice(0, equals), option.slice(equals + 1)]
    }))
    if (kind === 'obfs-local' || kind === 'simple-obfs')
      pluginFields = { plugin: 'obfs', 'plugin-opts': { mode: opts.obfs, host: opts['obfs-host'] } }
    else if (kind === 'v2ray-plugin')
      pluginFields = { plugin: 'v2ray-plugin', 'plugin-opts': { mode: opts.mode ?? 'websocket', host: opts.host, path: opts.path, tls: 'tls' in opts || undefined } }
    else throw new Error(`不支持 Shadowsocks 插件 ${kind}`)
  }
  return {
    ...(name && { name }),
    node: {
      type: 'ss',
      server: hostOf(address),
      port: portOf(address.port),
      cipher: user.slice(0, colon),
      password: user.slice(colon + 1),
      udp: true,
      ...pluginFields,
    },
  }
}

/** `ssr://Base64(主机:端口:协议:加密:混淆:Base64(密码)/?obfsparam=…&protoparam=…&remarks=…)`。 */
function shadowsocksR(body: string): { name?: string; node: Fields } {
  const decoded = decodeBase64(body)
  if (!decoded) throw new Error('ShadowsocksR 链接内容无效')
  const [main = '', query = ''] = decoded.split('/?')
  const parts = main.split(':')
  if (parts.length < 6) throw new Error('ShadowsocksR 链接格式无效')
  const [password64, obfs, cipher, protocol, port] = [parts.pop()!, parts.pop()!, parts.pop()!, parts.pop()!, parts.pop()!]
  const params = new URLSearchParams(query)
  const param = (key: string) => (params.get(key) ? decodeBase64(params.get(key)!) ?? undefined : undefined)
  const name = param('remarks')
  return {
    ...(name && { name }),
    node: {
      type: 'ssr',
      server: parts.join(':'),
      port: portOf(port),
      cipher,
      password: decodeBase64(password64) ?? password64,
      obfs,
      protocol,
      'obfs-param': param('obfsparam'),
      'protocol-param': param('protoparam'),
      udp: true,
    },
  }
}

function hysteria2(url: URL): Fields {
  const q = url.searchParams
  const auth = url.password ? `${decodeText(url.username)}:${decodeText(url.password)}` : decodeText(url.username)
  return {
    type: 'hysteria2',
    server: hostOf(url),
    port: portOf(url.port || 443),
    password: auth,
    ports: q.get('mport'),
    sni: q.get('sni'),
    alpn: list(q.get('alpn')),
    obfs: q.get('obfs'),
    'obfs-password': q.get('obfs-password'),
    'skip-cert-verify': bool(q.get('insecure')) || undefined,
  }
}

function hysteria(url: URL): Fields {
  const q = url.searchParams
  return {
    type: 'hysteria',
    server: hostOf(url),
    port: portOf(url.port),
    'auth-str': q.get('auth'),
    protocol: q.get('protocol'),
    up: q.get('upmbps'),
    down: q.get('downmbps'),
    sni: q.get('peer') ?? q.get('sni'),
    alpn: list(q.get('alpn')),
    obfs: q.get('obfsParam') ?? q.get('obfs'),
    'skip-cert-verify': bool(q.get('insecure')) || undefined,
  }
}

function tuic(url: URL): Fields {
  const q = url.searchParams
  return {
    type: 'tuic',
    server: hostOf(url),
    port: portOf(url.port),
    uuid: decodeText(url.username),
    password: decodeText(url.password),
    'congestion-controller': q.get('congestion_control'),
    'udp-relay-mode': q.get('udp_relay_mode'),
    alpn: list(q.get('alpn')),
    sni: q.get('sni'),
    'disable-sni': bool(q.get('disable_sni')) || undefined,
    'skip-cert-verify': bool(q.get('allow_insecure') ?? q.get('insecure')) || undefined,
  }
}

function anytls(url: URL): Fields {
  const q = url.searchParams
  return {
    type: 'anytls',
    server: hostOf(url),
    port: portOf(url.port || 443),
    password: decodeText(url.username),
    sni: q.get('sni'),
    alpn: list(q.get('alpn')),
    'client-fingerprint': q.get('fp'),
    'skip-cert-verify': bool(q.get('insecure') ?? q.get('allowInsecure')) || undefined,
  }
}

/** v2rayN 写的 `socks://Base64(账号:密码)@主机:端口`。 */
function v2raySocks(raw: string) {
  const match = /^socks:\/\/([^@]+)@(.+)$/i.exec(raw)
  if (!match || match[1]!.includes(':')) return raw
  const decoded = decodeBase64(decodeText(match[1]!))
  return decoded?.includes(':') ? `socks5://${decoded.split(':').map(encodeURIComponent).join(':')}@${match[2]}` : raw
}

const nodeOf = (fields: Fields): ProxyNode => {
  const parsed = proxyNodeSchema.safeParse(compact(fields))
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? '节点内容无效')
  return parsed.data
}
const nameOf = (url: URL) => (url.hash ? decodeText(url.hash.slice(1)).trim() || undefined : undefined)

/** 一行分享链接；不是分享链接（原生代理、认不出来）时返回空。认得但内容不对时报错，原因是给用户看的话。 */
export function parseShareLink(line: string): ProxyImportItem | null {
  const scheme = /^([a-z0-9]+):\/\//i.exec(line)?.[1]?.toLowerCase()
  if (!scheme) return null
  // 换成没有默认端口的协议：`http:` 会把 80 端口吞掉。
  const asUrl = (raw: string) => new URL(raw.replace(/^[a-z0-9]+:/i, 'proxy:'))
  const withName = (url: URL, node: Fields): ProxyImportItem => {
    const name = nameOf(url)
    return { ...(name && { name }), connection: { kind: 'node', node: nodeOf(node) } }
  }
  switch (scheme) {
    case 'vmess': {
      const { name, node } = vmess(line.slice('vmess://'.length).split('#')[0]!)
      return { ...(name && { name }), connection: { kind: 'node', node: nodeOf(node) } }
    }
    case 'ss': {
      const { name, node } = shadowsocks(line)
      return { ...(name && { name }), connection: { kind: 'node', node: nodeOf(node) } }
    }
    case 'ssr': {
      const { name, node } = shadowsocksR(line.slice('ssr://'.length))
      return { ...(name && { name }), connection: { kind: 'node', node: nodeOf(node) } }
    }
    case 'vless': {
      const url = asUrl(line)
      return withName(url, vless(url))
    }
    case 'trojan': {
      const url = asUrl(line)
      return withName(url, trojan(url))
    }
    case 'hysteria2':
    case 'hy2': {
      const url = asUrl(line)
      return withName(url, hysteria2(url))
    }
    case 'hysteria': {
      const url = asUrl(line)
      return withName(url, hysteria(url))
    }
    case 'tuic': {
      const url = asUrl(line)
      return withName(url, tuic(url))
    }
    case 'anytls': {
      const url = asUrl(line)
      return withName(url, anytls(url))
    }
    default:
      return null
  }
}

/** Clash 的一个 `proxies` 条目：http / socks5 换成原生代理，其余是节点。 */
export function clashProxy(entry: unknown): ProxyImportItem {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('节点格式无效')
  const { name, ...fields } = entry as Fields
  const type = String(fields.type ?? '')
  const label = typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, 100) } : {}
  if (type === 'http' || type === 'socks5') {
    if (type === 'socks5' && fields.tls) throw new Error('不支持带 TLS 的 SOCKS5 代理')
    const scheme = type === 'http' ? (fields.tls ? 'https' : 'http') : 'socks5'
    const host = String(fields.server ?? '')
    const connection = nativeConnectionOf({
      host: host.includes(':') ? `[${host}]` : host,
      port: String(fields.port ?? ''),
      ...(fields.username ? { username: String(fields.username) } : {}),
      ...(fields.password ? { password: String(fields.password) } : {}),
    }, scheme)
    if (typeof connection === 'string') throw new Error(connection)
    return { ...label, connection }
  }
  if (!(nodeProxyTypes as readonly string[]).includes(type)) throw new Error(type ? `不支持 ${type} 类型的节点` : '节点缺少类型')
  return { ...label, connection: { kind: 'node', node: nodeOf(fields) } }
}

/** YAML 里的节点列表：`proxies:`（Clash 配置）、或者直接是一列节点。不是这种 YAML 时返回空。 */
function yamlProxies(text: string): unknown[] | null {
  if (!/^\s*(proxies\s*:|-\s*\{|-\s*name\s*:)/m.test(text)) return null
  let document: unknown
  try {
    document = parseYaml(text, { maxAliasCount: 100 })
  } catch {
    return null
  }
  if (Array.isArray(document)) return document
  if (document && typeof document === 'object') {
    const proxies = (document as Fields).proxies ?? (document as Fields).Proxy
    if (Array.isArray(proxies)) return proxies
  }
  return null
}

/**
 * 解析要导入的文本（见文件开头）。没写类型的原生代理按 `scheme`。完全一样的只留第一条，计入 `duplicates`。
 */
export function parseProxyImport(text: string, scheme: NativeProxyType, depth = 0): ProxyImportParse {
  const result: ProxyImportParse = { items: [], invalid: [], duplicates: 0 }
  const seen = new Set<string>()
  const add = (item: ProxyImportItem) => {
    const key = connectionKey(item.connection)
    if (seen.has(key)) {
      result.duplicates += 1
      return
    }
    seen.add(key)
    result.items.push(item)
  }
  const proxies = yamlProxies(text)
  if (proxies) {
    proxies.forEach((entry, index) => {
      try {
        add(clashProxy(entry))
      } catch (error) {
        const name = entry && typeof entry === 'object' ? String((entry as Fields).name ?? '') : ''
        result.invalid.push({ line: index + 1, text: name || `第 ${index + 1} 个节点`, message: (error as Error).message })
      }
    })
    return result
  }
  // 整段 Base64：订阅内容。
  if (depth === 0 && !/[:#]/.test(text.trim())) {
    const decoded = decodeBase64(text)
    if (decoded) return parseProxyImport(decoded, scheme, 1)
  }
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('//')) return
    const fail = (message: string) => result.invalid.push({ line: index + 1, text: line.slice(0, 200), message })
    try {
      const link = parseShareLink(line)
      if (link) return add(link)
    } catch (error) {
      return fail((error as Error).message || '链接格式无效')
    }
    const plain = v2raySocks(line)
    // 整行认得就不拆名称：密码里可能有 `#`。
    let pasted = parseProxyText(plain)
    let name: string | undefined
    const hash = plain.lastIndexOf('#')
    if (!pasted && hash > 0) {
      pasted = parseProxyText(plain.slice(0, hash))
      name = decodeText(plain.slice(hash + 1)).trim() || undefined
    }
    if (!pasted) return fail(/^[a-z0-9]+:\/\//i.test(line) ? '不支持这种链接' : '无法识别代理地址')
    const connection: ProxyConnection | string = nativeConnectionOf(pasted, scheme)
    if (typeof connection === 'string') return fail(connection)
    add({ ...(name && { name: name.slice(0, 100) }), connection })
  })
  return result
}
