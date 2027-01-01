import { z } from 'zod'

/*
 * 配置里的 Cookie：粘贴进编辑器，启动时写进浏览器。Cookie 是登录凭据，内容存在 core 的加密参数库里，
 * 配置上只有引用（`FingerprintCookieJar`）。这里是页面和 core 共用的形状、解析与合并：
 * 页面用它预览和合并，core 在保存时再校验一次（可信边界）。
 */

/** Chromium 的上限（`net/cookies/cookie_monster.h`）：一个域名 180 条，一共 3300 条。 */
export const FINGERPRINT_COOKIES_MAX = 3300
export const FINGERPRINT_COOKIES_PER_DOMAIN = 180
/** Chromium 拒绝名称加值超过 4096 字节的 Cookie（`kMaxCookieNamePlusValueSize`）。 */
const MAX_NAME_VALUE_BYTES = 4096
/** 一次粘贴的文本上限：3300 条带全部字段的 JSON 约 1 MB。 */
export const FINGERPRINT_COOKIE_TEXT_MAX = 4 * 1024 * 1024
/** 配置上最多记下的域名个数（列表和编辑器里显示），总数另记。 */
const JAR_DOMAINS = 20

function hasControlCharacter(text: string) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}
const domainPattern = /^\.?[a-z0-9_-]+(\.[a-z0-9_-]+)*$/
const ipv4 = /^\d{1,3}(\.\d{1,3}){3}$/
const bytes = (text: string) => new TextEncoder().encode(text).length

export const fingerprintCookieSchema = z
  .strictObject({
    name: z
      .string()
      .min(1, 'Cookie 名称不能为空')
      .refine(
        (value) => !hasControlCharacter(value) && !/[;=]/.test(value),
        'Cookie 名称不能含有分号、等号或控制字符'
      ),
    value: z
      .string()
      .refine((value) => !hasControlCharacter(value) && !value.includes(';'), 'Cookie 的值不能含有分号或控制字符'),
    /** 以点开头时对这个域名和它的所有子域名生效，否则只属于这个主机。 */
    domain: z.string().max(254).regex(domainPattern, 'Cookie 的域名无效'),
    path: z.string().max(1024).startsWith('/', 'Cookie 的路径须以 / 开头'),
    /** 过期时间（Unix 秒）；省略时是会话 Cookie。 */
    expires: z.number().positive().optional(),
    httpOnly: z.boolean(),
    secure: z.boolean(),
    sameSite: z.enum(['Strict', 'Lax', 'None']).optional(),
  })
  .refine(
    (cookie) => bytes(cookie.name) + bytes(cookie.value) <= MAX_NAME_VALUE_BYTES,
    'Cookie 的名称加值超过 4096 字节'
  )
export type FingerprintCookie = z.infer<typeof fingerprintCookieSchema>

/** 浏览器按名称、域名、路径区分 Cookie：三者都相同的是同一条。 */
export const fingerprintCookieKey = (cookie: Pick<FingerprintCookie, 'name' | 'domain' | 'path'>) =>
  `${cookie.name}\u0000${cookie.domain}\u0000${cookie.path}`
const bare = (domain: string) => domain.replace(/^\.+/, '')

function cookieListProblem(cookies: readonly FingerprintCookie[]): string | undefined {
  if (cookies.length > FINGERPRINT_COOKIES_MAX) return `Cookie 最多 ${FINGERPRINT_COOKIES_MAX} 条`
  const keys = new Set<string>()
  const perDomain = new Map<string, number>()
  for (const cookie of cookies) {
    const key = fingerprintCookieKey(cookie)
    if (keys.has(key)) return `存在名称、域名和路径均相同的 Cookie：${cookie.name}（${cookie.domain}${cookie.path}）`
    keys.add(key)
    const domain = bare(cookie.domain)
    const count = (perDomain.get(domain) ?? 0) + 1
    if (count > FINGERPRINT_COOKIES_PER_DOMAIN)
      return `${domain} 的 Cookie 不能超过 ${FINGERPRINT_COOKIES_PER_DOMAIN} 条`
    perDomain.set(domain, count)
  }
  return undefined
}

export const fingerprintCookiesSchema = z.array(fingerprintCookieSchema).superRefine((cookies, ctx) => {
  const problem = cookieListProblem(cookies)
  if (problem) ctx.addIssue({ code: 'custom', message: problem })
})

/**
 * 这份 Cookie 覆盖的域名：去掉开头的点，子域名并入已经列出的上级域名（`www.example.com` 并入
 * `example.com`），按条数从多到少排。启动时按这些域名先清后写，配置上也记它们用来显示。
 */
export function fingerprintCookieDomains(cookies: readonly Pick<FingerprintCookie, 'domain'>[]): string[] {
  const counts = new Map<string, number>()
  for (const cookie of cookies) counts.set(bare(cookie.domain), (counts.get(bare(cookie.domain)) ?? 0) + 1)
  const roots: string[] = []
  for (const domain of [...counts.keys()].sort((a, b) => a.length - b.length || a.localeCompare(b)))
    if (!roots.some((root) => domain === root || domain.endsWith(`.${root}`))) roots.push(domain)
  const total = new Map(roots.map((root) => [root, 0]))
  for (const [domain, count] of counts) {
    const root = roots.find((item) => domain === item || domain.endsWith(`.${item}`))!
    total.set(root, total.get(root)! + count)
  }
  return roots.sort((a, b) => total.get(b)! - total.get(a)! || a.localeCompare(b))
}

/**
 * 配置上的 Cookie 引用。内容在加密参数库里，键是 `id`；内容一改就换一个新 `id`，所以 `id` 同时是版本：
 * 每个数据目录对同一个 `id` 只写一次（见 engine 的 `applyProfileCookies`）。这个字段由 core 维护，
 * 页面传来的值不用。
 */
export const fingerprintCookieJarSchema = z.strictObject({
  id: z.uuid(),
  count: z.number().int().min(1).max(FINGERPRINT_COOKIES_MAX),
  /** 覆盖的域名（`fingerprintCookieDomains`），最多记 20 个。 */
  domains: z.array(z.string().max(254)).min(1).max(JAR_DOMAINS),
  /** 一共覆盖几个域名。 */
  domainCount: z.number().int().min(1),
  updatedAt: z.number().int().nonnegative(),
})
export type FingerprintCookieJar = z.infer<typeof fingerprintCookieJarSchema>

export function fingerprintCookieJar(
  id: string,
  cookies: readonly FingerprintCookie[],
  now = Date.now()
): FingerprintCookieJar {
  const domains = fingerprintCookieDomains(cookies)
  return { id, count: cookies.length, domains: domains.slice(0, JAR_DOMAINS), domainCount: domains.length, updatedAt: now }
}

/**
 * 保存配置时对 Cookie 的改动：`replace` 时用 `cookies` 替换已保存的（空表示清空），
 * 否则合并进已保存的（名称、域名、路径都相同的用新的）。不传表示不改。
 */
export const fingerprintCookieChangeSchema = z.strictObject({
  replace: z.boolean(),
  cookies: fingerprintCookiesSchema,
})
export type FingerprintCookieChange = z.infer<typeof fingerprintCookieChangeSchema>

/** 合并两份 Cookie：同一条（`fingerprintCookieKey`）用 `added` 的。`replaced` 是被替换的条数。 */
export function mergeFingerprintCookies(
  base: readonly FingerprintCookie[],
  added: readonly FingerprintCookie[]
): { cookies: FingerprintCookie[]; replaced: number } {
  const merged = new Map(base.map((cookie) => [fingerprintCookieKey(cookie), cookie]))
  let replaced = 0
  for (const cookie of added) {
    const key = fingerprintCookieKey(cookie)
    if (merged.delete(key)) replaced++
    merged.set(key, cookie)
  }
  return { cookies: [...merged.values()], replaced }
}

export type FingerprintCookieFormat = 'json' | 'netscape' | 'header'
export type ParsedFingerprintCookies = {
  format: FingerprintCookieFormat
  cookies: FingerprintCookie[]
  /** 已经过期、没有导入的条数。 */
  expired: number
  /** 同一份里重复的条数（名称、域名、路径都相同），保留后出现的。 */
  duplicates: number
  /** Playwright 的 storageState 里带了 localStorage：只导入 Cookie。 */
  storage: boolean
}
type Position = { line: number } | { entry: number }
/** 解析失败：`reason` 是不带位置的原因，`position` 是第几行（Netscape）或第几条（JSON、Name=Value）。 */
export class FingerprintCookieError extends Error {
  override name = 'FingerprintCookieError'
  constructor(
    readonly reason: string,
    readonly position?: Position
  ) {
    super(position ? `${'line' in position ? `第 ${position.line} 行` : `第 ${position.entry} 条`}：${reason}` : reason)
  }
}

/** 解析前的一条：字段可能缺失或类型不对，`normalize` 负责检查。 */
type Candidate = {
  name: unknown
  value: unknown
  domain: unknown
  path?: unknown
  expires?: number | undefined
  httpOnly?: boolean
  secure?: boolean
  sameSite?: FingerprintCookie['sameSite']
  /** 浏览器扩展导出的 `hostOnly`：true 只属于这个主机，false 含子域名；省略时按域名开头有没有点。 */
  hostOnly?: boolean | undefined
}

/** 支持的三种格式：JSON（浏览器扩展、CDP、Puppeteer、Playwright、Selenium 导出的），Netscape（cookies.txt），Name=Value（请求头）。 */
export function detectFingerprintCookieFormat(text: string): FingerprintCookieFormat {
  const source = text.trim()
  if (source.startsWith('[') || source.startsWith('{')) return 'json'
  const lines = source.split(/\r?\n/)
  if (/^#\s*(Netscape\s+)?HTTP Cookie File/i.test(lines[0] ?? '')) return 'netscape'
  const tabbed = (line: string) => (!line.startsWith('#') || line.startsWith('#HttpOnly_')) && line.split('\t').length >= 6
  return lines.some(tabbed) ? 'netscape' : 'header'
}

/**
 * 把粘贴的文本解析成 Cookie。Name=Value 没有域名，要给 `domain`（填网址或域名都可以）。
 * 过期的不导入（`expired`），同一份里重复的保留后面的（`duplicates`）；其他问题抛出 `FingerprintCookieError`。
 */
export function parseFingerprintCookies(
  text: string,
  options: { domain?: string | undefined; now?: number } = {}
): ParsedFingerprintCookies {
  const source = text.trim()
  if (!source) throw new FingerprintCookieError('没有 Cookie')
  if (source.length > FINGERPRINT_COOKIE_TEXT_MAX) throw new FingerprintCookieError('内容过长，单次最多 4 MB')
  const format = detectFingerprintCookieFormat(source)
  const read =
    format === 'json' ? fromJson(source) : format === 'netscape' ? fromNetscape(source) : fromHeader(source, options.domain)
  const now = (options.now ?? Date.now()) / 1000
  const kept = new Map<string, FingerprintCookie>()
  let expired = 0
  let duplicates = 0
  for (const { candidate, position } of read.entries) {
    const cookie = normalize(candidate, position)
    if (cookie.expires !== undefined && cookie.expires <= now) {
      expired++
      continue
    }
    const key = fingerprintCookieKey(cookie)
    if (kept.delete(key)) duplicates++
    kept.set(key, cookie)
  }
  const cookies = [...kept.values()]
  const problem = cookieListProblem(cookies)
  if (problem) throw new FingerprintCookieError(problem)
  if (!cookies.length) throw new FingerprintCookieError(expired ? '这些 Cookie 都已经过期' : '没有 Cookie')
  return { format, cookies, expired, duplicates, storage: read.storage }
}

type Entries = { entries: { candidate: Candidate; position: Position }[]; storage: boolean }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function fromJson(source: string): Entries {
  let data: unknown
  try {
    data = JSON.parse(source)
  } catch {
    throw new FingerprintCookieError('不是有效的 JSON')
  }
  let list: unknown[]
  let storage = false
  if (Array.isArray(data)) list = data
  else if (isRecord(data) && Array.isArray(data.cookies)) {
    list = data.cookies
    storage = Array.isArray(data.origins) && data.origins.length > 0
  } else if (isRecord(data) && 'name' in data) list = [data]
  else throw new FingerprintCookieError('JSON 须为 Cookie 数组或包含 cookies 数组的对象')
  return {
    storage,
    entries: list.map((item, index) => {
      const position = { entry: index + 1 }
      if (!isRecord(item)) throw new FingerprintCookieError('不是有效的 Cookie 对象', position)
      return { candidate: fromJsonEntry(item, position), position }
    }),
  }
}

function fromJsonEntry(item: Record<string, unknown>, position: Position): Candidate {
  // 丢弃分区键再按普通 Cookie 去重会改变作用范围，并合并不同分区的数据。
  if (item.partitionKey != null || item.partitioned === true || item.partitionKeyOpaque === true)
    throw new FingerprintCookieError('暂不支持导入分区 Cookie，请移除该条后重试', position)
  let { domain, path } = item
  let hostOnly = typeof item.hostOnly === 'boolean' ? item.hostOnly : undefined
  // CDP 的写法可以只给 url：属于这个主机。
  if (domain === undefined && typeof item.url === 'string') {
    try {
      const url = new URL(item.url)
      domain = url.hostname
      path ??= url.pathname
      hostOnly = true
    } catch {
      throw new FingerprintCookieError('url 不是有效的网址', position)
    }
  }
  const value = typeof item.value === 'number' || typeof item.value === 'boolean' ? String(item.value) : item.value
  return {
    name: item.name,
    value,
    domain,
    path: path ?? '/',
    expires: item.session === true ? undefined : expiresOf(item.expirationDate ?? item.expires ?? item.expiry, position),
    httpOnly: item.httpOnly === true || item.httponly === true,
    secure: item.secure === true,
    sameSite: sameSiteOf(item.sameSite),
    hostOnly,
  }
}

/** 秒（扩展、CDP、Selenium）、毫秒或日期字符串；0、-1 和空是会话 Cookie。 */
function expiresOf(value: unknown, position: Position): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const number = typeof value === 'string' && !/^-?\d+(\.\d+)?$/.test(value.trim()) ? Date.parse(value) / 1000 : Number(value)
  if (!Number.isFinite(number)) throw new FingerprintCookieError('过期时间无法识别', position)
  if (number <= 0) return undefined
  return number > 1e11 ? number / 1000 : number
}

function sameSiteOf(value: unknown): FingerprintCookie['sameSite'] {
  const text = typeof value === 'string' ? value.toLowerCase() : ''
  if (text === 'no_restriction' || text === 'none') return 'None'
  if (text === 'lax') return 'Lax'
  if (text === 'strict') return 'Strict'
  return undefined
}

function fromNetscape(source: string): Entries {
  const entries: Entries['entries'] = []
  source.split(/\r?\n/).forEach((raw, index) => {
    const position = { line: index + 1 }
    let line = raw.trim() ? raw.replace(/\r$/, '') : ''
    if (!line) return
    const httpOnly = line.startsWith('#HttpOnly_')
    if (httpOnly) line = line.slice('#HttpOnly_'.length)
    else if (line.startsWith('#')) return
    const fields = line.split('\t')
    // 值为空时有的工具不写最后一个制表符。
    if (fields.length === 6) fields.push('')
    if (fields.length !== 7) throw new FingerprintCookieError('Netscape 格式每行须有 7 列，以制表符分隔', position)
    const [domain, subdomains, path, secure, expires, name, value] = fields as [string, string, string, string, string, string, string]
    entries.push({
      position,
      candidate: {
        name,
        value,
        domain,
        path: path || '/',
        expires: expiresOf(expires, position),
        httpOnly,
        secure: secure.toUpperCase() === 'TRUE',
        hostOnly: subdomains.toUpperCase() !== 'TRUE',
      },
    })
  })
  return { entries, storage: false }
}

/** Name=Value 的所属网站：可以填网址或域名，对这个域名和它的子域名生效（IP 和 localhost 只属于这个主机）。 */
function siteDomain(input: string | undefined): { domain: string; hostOnly: boolean } {
  const text = input?.trim()
  if (!text) throw new FingerprintCookieError('Name=Value 格式没有域名，请填写这些 Cookie 所属的网站')
  let host: string
  try {
    host = new URL(text.includes('://') ? text : `http://${text}`).hostname
  } catch {
    throw new FingerprintCookieError('所属网站不是有效的域名或网址')
  }
  const hostOnly = ipv4.test(host) || !host.includes('.')
  return { domain: hostOnly ? host : `.${host.replace(/^\.+/, '')}`, hostOnly }
}

function fromHeader(source: string, site: string | undefined): Entries {
  const parts = source
    .replace(/^cookie\s*:\s*/i, '')
    .split(/;|\r?\n/)
    .map((part) => part.trim())
    .filter(Boolean)
  const target = siteDomain(site)
  return {
    storage: false,
    entries: parts.map((part, index) => {
      const position = { entry: index + 1 }
      const at = part.indexOf('=')
      if (at <= 0) throw new FingerprintCookieError('不是“名称=值”格式', position)
      return {
        position,
        candidate: { name: part.slice(0, at).trim(), value: part.slice(at + 1).trim(), path: '/', ...target },
      }
    }),
  }
}

/** 主机名转成浏览器用的写法（小写、国际化域名转 punycode）；转不了时原样返回，由格式校验报错。 */
function asciiHost(host: string): string {
  try {
    return new URL(`http://${host}`).hostname
  } catch {
    return host.toLowerCase()
  }
}

function normalize(candidate: Candidate, position: Position): FingerprintCookie {
  if (typeof candidate.name !== 'string' || !candidate.name) throw new FingerprintCookieError('缺少名称（name）', position)
  if (typeof candidate.value !== 'string') throw new FingerprintCookieError('缺少值（value）', position)
  if (typeof candidate.domain !== 'string' || !bare(candidate.domain.trim()))
    throw new FingerprintCookieError('缺少域名（domain）', position)
  if (typeof candidate.path !== 'string') throw new FingerprintCookieError('路径（path）须为文本', position)
  const written = candidate.domain.trim()
  const host = asciiHost(bare(written))
  const hostOnly = candidate.hostOnly ?? !written.startsWith('.')
  let domain = hostOnly || ipv4.test(host) ? host : `.${host}`
  let path = candidate.path || '/'
  let secure = candidate.secure ?? false
  // 浏览器对这两个前缀的规定：__Host- 只属于这个主机、路径是 /、要求 HTTPS；__Secure- 要求 HTTPS。
  if (candidate.name.startsWith('__Host-')) {
    domain = host
    path = '/'
    secure = true
  }
  if (candidate.name.startsWith('__Secure-') || candidate.sameSite === 'None') secure = true
  const result = fingerprintCookieSchema.safeParse({
    name: candidate.name,
    value: candidate.value,
    domain,
    path,
    ...(candidate.expires !== undefined && { expires: candidate.expires }),
    httpOnly: candidate.httpOnly ?? false,
    secure,
    ...(candidate.sameSite && { sameSite: candidate.sameSite }),
  })
  if (!result.success) throw new FingerprintCookieError(result.error.issues[0]?.message ?? 'Cookie 无效', position)
  return result.data
}
