import dns from 'node:dns/promises'
import net from 'node:net'
import tls from 'node:tls'
import { fingerprintProxyExitSchema, type FingerprintProxyExit } from '@solipaw/contracts'

export type ExitProxy = { server: string; username?: string; password?: string }

const endpoints = ['https://ipinfo.io/json', 'https://ipwho.is/']
/** 明文端口收到 TLS 握手时的表现：断开，或回一段不是 TLS 的内容。证书错误不在其中，那是真的 HTTPS 代理。 */
const plainPortFailures = new Set(['ECONNRESET', 'EPROTO', 'ERR_SSL_WRONG_VERSION_NUMBER'])
/** 问题在代理这一端（连不上代理、账号不对、类型不对），换查询地址也一样，不再试别的地址。 */
class ProxyError extends Error {}
class ProxyTlsError extends ProxyError {
  constructor(cause: Error) {
    super('代理不支持 HTTPS 加密连接。Clash 等本地代理的端口通常不加密，请将代理类型改为 HTTP 或 SOCKS5。', { cause })
  }
}
/** 连不上代理本身时给用户看的原因；没列出的用系统的原文。 */
const proxyConnectFailures: Record<string, string> = {
  ECONNREFUSED: '代理拒绝连接，请检查地址和端口',
  ENOTFOUND: '找不到代理地址',
  EAI_AGAIN: '找不到代理地址',
  ETIMEDOUT: '连接代理超时',
  ECONNRESET: '代理断开了连接',
}
/** 检测取消时（别的地址已有结果，或连通检测已失败）断开连接用的原因。 */
const cancelled = () => new Error('已取消')
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))
/** 该国家的系统里 Chrome 报告的语言列表，与 solibrowser 的 `profiles/geo.mjs` 相同。 */
const countryLanguages: Record<string, string> = {
  US: 'en-US,en', GB: 'en-GB,en', CA: 'en-CA,en,fr-CA', AU: 'en-AU,en', NZ: 'en-NZ,en', IE: 'en-IE,en',
  IN: 'en-IN,en,hi', SG: 'en-SG,en,zh-CN', ZA: 'en-ZA,en', PH: 'en-PH,en,fil', CN: 'zh-CN,zh', TW: 'zh-TW,zh',
  HK: 'zh-HK,zh,en', JP: 'ja-JP,ja', KR: 'ko-KR,ko', DE: 'de-DE,de', AT: 'de-AT,de', CH: 'de-CH,de,fr-CH',
  FR: 'fr-FR,fr', BE: 'fr-BE,fr,nl-BE', ES: 'es-ES,es', MX: 'es-MX,es', AR: 'es-AR,es', CL: 'es-CL,es',
  CO: 'es-CO,es', IT: 'it-IT,it', PT: 'pt-PT,pt', BR: 'pt-BR,pt', NL: 'nl-NL,nl', SE: 'sv-SE,sv', NO: 'nb-NO,nb',
  DK: 'da-DK,da', FI: 'fi-FI,fi', PL: 'pl-PL,pl', CZ: 'cs-CZ,cs', HU: 'hu-HU,hu', RO: 'ro-RO,ro', GR: 'el-GR,el',
  TR: 'tr-TR,tr', RU: 'ru-RU,ru', UA: 'uk-UA,uk', IL: 'he-IL,he', SA: 'ar-SA,ar', AE: 'ar-AE,ar,en',
  EG: 'ar-EG,ar', TH: 'th-TH,th', VN: 'vi-VN,vi', ID: 'id-ID,id', MY: 'ms-MY,ms,en',
}

/** 表里没有的国家取 ICU 推断的主要语言。 */
function countryLanguageList(country: string) {
  const listed = countryLanguages[country]
  if (listed) return listed.split(',')
  const { language } = new Intl.Locale('und', { region: country }).maximize()
  return [`${language}-${country}`, language]
}

/**
 * 每一步自己监听错误；这个兜底只接住两步之间出现的（比如检测取消时断开），免得没人监听的 `error` 让进程退出。
 * 出错的连接已经断开，下一步看到 `destroyed` 立刻失败。
 */
function sinkErrors<T extends net.Socket>(socket: T) {
  socket.on('error', () => undefined)
  return socket
}
function nextChunk(socket: net.Socket, timeout: number) {
  return new Promise<Buffer>((resolve, reject) => {
    if (socket.destroyed) return reject(new Error('代理关闭了连接'))
    const timer = setTimeout(() => socket.destroy(new Error('代理响应超时')), timeout)
    const finish = (handler: () => void) => {
      clearTimeout(timer)
      socket.off('data', data)
      socket.off('error', error)
      socket.off('close', closed)
      handler()
    }
    const data = (chunk: Buffer) => finish(() => resolve(chunk))
    const error = (cause: Error) => finish(() => reject(cause))
    const closed = () => finish(() => reject(new Error('代理关闭了连接')))
    socket.once('data', data)
    socket.once('error', error)
    socket.once('close', closed)
  })
}
async function readUntil(socket: net.Socket, complete: (buffer: Buffer) => boolean, timeout: number) {
  let buffer = Buffer.alloc(0)
  while (!complete(buffer)) buffer = Buffer.concat([buffer, await nextChunk(socket, timeout)])
  return buffer
}
async function socks5(socket: net.Socket, proxy: ExitProxy, host: string, port: number, timeout: number) {
  const { username, password = '' } = proxy
  socket.write(Buffer.from(username ? [5, 2, 0, 2] : [5, 1, 0]))
  const [version, method] = await readUntil(socket, (buffer) => buffer.length >= 2, timeout)
  if (version !== 5 || (method !== 0 && !(method === 2 && username))) throw new ProxyError('SOCKS5 代理不支持此认证方式')
  if (method === 2) {
    const user = Buffer.from(username!)
    const pass = Buffer.from(password)
    socket.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]))
    const reply = await readUntil(socket, (buffer) => buffer.length >= 2, timeout)
    if (reply[1] !== 0) throw new ProxyError('SOCKS5 代理账号或密码错误')
  }
  const name = Buffer.from(host)
  socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([port >> 8, port & 255])]))
  const size = (buffer: Buffer) =>
    buffer.length < 5 ? Infinity : 4 + ({ 1: 4, 3: 1 + buffer[4]!, 4: 16 }[buffer[3]!] ?? 0) + 2
  const reply = await readUntil(socket, (buffer) => buffer.length >= size(buffer), timeout)
  if (reply[1] !== 0) throw new Error('SOCKS5 代理无法连接查询服务')
}
/**
 * 和内核一样走 Chromium 原生的 SOCKS4：本机把域名解析成 IPv4 再交给代理，没有账号（USERID 留空）。
 * 见 solibrowser `profiles/geo.mjs`。
 */
async function socks4(socket: net.Socket, host: string, port: number, timeout: number) {
  const address = net.isIPv4(host)
    ? host
    : (
        await dns.lookup(host, { family: 4 }).catch(() => {
          throw new Error(`SOCKS4 代理只能连接 IPv4 地址，${host} 没有 IPv4 地址`)
        })
      ).address
  socket.write(Buffer.from([4, 1, port >> 8, port & 255, ...address.split('.').map(Number), 0]))
  const reply = await readUntil(socket, (buffer) => buffer.length >= 8, timeout)
  if (reply[1] !== 0x5a) throw new Error('SOCKS4 代理无法连接查询服务')
}
async function httpConnect(socket: net.Socket, proxy: ExitProxy, host: string, port: number, timeout: number) {
  const auth = proxy.username
    ? `Proxy-Authorization: Basic ${Buffer.from(`${proxy.username}:${proxy.password ?? ''}`).toString('base64')}\r\n`
    : ''
  socket.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n${auth}\r\n`)
  const reply = await readUntil(socket, (buffer) => buffer.includes('\r\n\r\n'), timeout)
  const text = reply.toString('latin1')
  const status = Number(text.split(' ')[1])
  if (status === 200) return
  if (status === 407) throw new ProxyError('HTTP 代理账号或密码错误')
  // 代理常在正文里写原因（如 "ip forbidden"）：只取和响应头一起到的第一行纯文本，HTML 页面不要。
  const body = text.slice(text.indexOf('\r\n\r\n') + 4).trim().split(/\r?\n/, 1)[0] ?? ''
  const reason = /^[\x20-\x7e]{1,80}$/.test(body) && !body.startsWith('<') ? body : ''
  // 403 不算代理这一端的错误：有的代理商只是不许访问某个网站，换个查询地址可能就通。
  if (status === 403)
    throw new Error(
      `HTTP 代理拒绝了连接（403${reason && ` ${reason}`}）。代理商可能要求把本机 IP 加入白名单，或不接受本机所在地区的 IP 直接连接`
    )
  throw new Error(`HTTP 代理返回状态 ${status}${reason && `（${reason}）`}`)
}
function connect(host: string, port: number, secure: boolean, timeout: number, signal?: AbortSignal) {
  return new Promise<net.Socket>((resolve, reject) => {
    if (signal?.aborted) return reject(cancelled())
    const socket = sinkErrors(
      secure ? tls.connect({ host, port, ...(net.isIP(host) ? {} : { servername: host }) }) : net.connect({ host, port })
    )
    // 连上之后也一直有效：代理握手在这个连接上进行。
    const abort = () => socket.destroy(cancelled())
    signal?.addEventListener('abort', abort, { once: true })
    socket.once('close', () => signal?.removeEventListener('abort', abort))
    const timer = setTimeout(() => socket.destroy(new Error('连接超时')), timeout)
    socket.once(secure ? 'secureConnect' : 'connect', () => {
      clearTimeout(timer)
      socket.off('error', reject)
      resolve(socket)
    })
    socket.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    socket.once('close', () => {
      clearTimeout(timer)
      reject(new Error('连接已关闭'))
    })
  })
}
/**
 * 经代理连到 `host:port` 的 TCP 隧道（HTTP CONNECT、SOCKS4、SOCKS5；HTTPS 代理先和代理握 TLS）。调用方在上面再握目标的 TLS。
 * 代理检测之外，core 从 Chrome 应用商店下载扩展也走它。
 */
export async function openProxyTunnel(proxy: ExitProxy, host: string, port: number, timeout: number) {
  return open(proxy, host, port, timeout)
}
async function open(proxy: ExitProxy, host: string, port: number, timeout: number, signal?: AbortSignal) {
  const url = new URL(proxy.server)
  const scheme = url.protocol.slice(0, -1) as 'http' | 'https' | 'socks4' | 'socks5'
  const proxyPort = Number(url.port) || { http: 80, https: 443, socks4: 1080, socks5: 1080 }[scheme]
  const socket = await connect(url.hostname.replace(/^\[|\]$/g, ''), proxyPort, scheme === 'https', timeout, signal).catch(
    (error: NodeJS.ErrnoException) => {
      if (signal?.aborted) throw error
      if (scheme === 'https' && plainPortFailures.has(error.code ?? '')) throw new ProxyTlsError(error)
      throw new ProxyError(proxyConnectFailures[error.code ?? ''] ?? error.message, { cause: error })
    }
  )
  try {
    if (scheme === 'socks4') await socks4(socket, host, port, timeout)
    else await (scheme === 'socks5' ? socks5 : httpConnect)(socket, proxy, host, port, timeout)
  } catch (error) {
    socket.destroy()
    throw error
  }
  return socket
}
/** ipinfo.io 和 ipwho.is 的字段不同，只取用得到的部分。 */
type LookupAnswer = {
  success?: boolean
  status?: string
  ip?: string
  query?: string
  loc?: string
  country?: string
  country_code?: string
  countryCode?: string
  timezone?: string | { id?: string }
  latitude?: number
  longitude?: number
  lat?: number
  lon?: number
}
/**
 * 经代理（不传时直连）发一个 GET，读完整个响应：状态码和正文。`timeout` 管每一段：连代理和建隧道的每一步，
 * 以及之后握手加读完响应。`signal` 取消时立刻断开。
 */
async function request(
  proxy: ExitProxy | undefined,
  target: string,
  timeout: number,
  signal?: AbortSignal,
  options: { headers?: Record<string, string>; maxBytes?: number } = {}
) {
  const url = new URL(target)
  const secure = url.protocol === 'https:'
  const port = Number(url.port) || (secure ? 443 : 80)
  let socket = proxy
    ? await open(proxy, url.hostname, port, timeout, signal)
    : await connect(url.hostname, port, false, timeout, signal)
  const abort = () => socket.destroy(cancelled())
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => socket.destroy(new Error('查询超时')), timeout)
  try {
    if (secure) {
      if (socket.destroyed) throw new Error('代理关闭了连接')
      const encrypted = sinkErrors(tls.connect({ socket, servername: url.hostname }))
      socket = encrypted
      await new Promise<void>((resolve, reject) => {
        encrypted.once('secureConnect', resolve)
        encrypted.once('error', reject)
        encrypted.once('close', () => reject(new Error('查询服务关闭了连接')))
      })
    }
    const headers = { Accept: 'application/json', 'User-Agent': 'solipaw-proxy-check', ...options.headers }
    socket.write(
      `GET ${url.pathname}${url.search} HTTP/1.0\r\nHost: ${url.host}\r\n` +
        Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join('') +
        'Connection: close\r\n\r\n'
    )
    const chunks: Buffer[] = []
    let size = 0
    if (socket.destroyed) throw new Error('查询服务关闭了连接')
    const limit = options.maxBytes ?? 1024 * 1024
    await new Promise<void>((resolve, reject) => {
      socket.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > limit) return socket.destroy(new Error('响应内容过大'))
        chunks.push(chunk)
      })
      socket.once('error', reject)
      socket.once('close', () => resolve())
    })
    const raw = Buffer.concat(chunks)
    const split = raw.indexOf('\r\n\r\n')
    const head = raw.subarray(0, split < 0 ? raw.length : split).toString('latin1')
    const fields = new Map(head.split('\r\n').slice(1).flatMap((line) => {
      const colon = line.indexOf(':')
      return colon > 0 ? [[line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()] as const] : []
    }))
    const bytes = split < 0 ? Buffer.alloc(0) : raw.subarray(split + 4)
    return { status: Number(head.split(' ')[1]), headers: fields, bytes, body: bytes.toString('utf8') }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    socket.destroy()
  }
}
async function fetchJson<T = LookupAnswer>(
  proxy: ExitProxy | undefined,
  target: string,
  timeout: number,
  signal?: AbortSignal
): Promise<T> {
  const { status, body } = await request(proxy, target, timeout, signal)
  if (status !== 200) throw new Error(`查询服务返回状态 ${status}`)
  return JSON.parse(body) as T
}
function normalize(body: LookupAnswer): FingerprintProxyExit {
  if (body.success === false || body.status === 'fail') throw new Error('查询服务未返回此 IP 的信息')
  const [latitude, longitude] = String(body.loc ?? '').split(',').map(Number)
  const country = body.country_code ?? body.countryCode ?? body.country
  return fingerprintProxyExitSchema.parse({
    ip: body.ip ?? body.query,
    country,
    timezone: typeof body.timezone === 'string' ? body.timezone : body.timezone?.id,
    latitude: body.latitude ?? body.lat ?? latitude,
    longitude: body.longitude ?? body.lon ?? longitude,
    languages: country ? countryLanguageList(country) : undefined,
  })
}

/**
 * 依次开始 `targets`：前一个失败，或 `stagger` 毫秒还没结果，就开始下一个（0 是同时开始）；取最先成功的，其余的断开。
 * 代理这一端的错误（`ProxyError`）换地址也一样，立刻报错。都失败时相同的原因只报一次，不同的带上地址。
 */
async function firstSuccess<T>(
  targets: readonly string[],
  stagger: number,
  outer: AbortSignal | undefined,
  work: (target: string, signal: AbortSignal) => Promise<T>
): Promise<T> {
  if (!targets.length) throw new Error('没有可用的查询地址')
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (outer?.aborted) cancel()
  outer?.addEventListener('abort', cancel, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<T>((resolve, reject) => {
      const failures: { target: string; message: string }[] = []
      let started = 0
      const next = () => {
        clearTimeout(timer)
        if (started >= targets.length) return
        const target = targets[started++]!
        if (started < targets.length) timer = setTimeout(next, stagger)
        work(target, controller.signal).then(resolve, (error: unknown) => {
          if (error instanceof ProxyError) return reject(error)
          failures.push({ target, message: errorMessage(error) })
          if (failures.length < targets.length) return next()
          const messages = [...new Set(failures.map((failure) => failure.message))]
          reject(new Error(messages.length === 1
            ? messages[0]!
            : failures.map((failure) => `${new URL(failure.target).host}: ${failure.message}`).join('；')))
        })
      }
      next()
    })
  } finally {
    clearTimeout(timer)
    outer?.removeEventListener('abort', cancel)
    cancel()
  }
}

/** 查出口时第一家多久没回答就同时问第二家：大多数时候只连一家，第一家慢或被墙时也不用等它超时。 */
const EXIT_STAGGER = 2_000
/** 代理的出口；不传代理时是这台电脑的出口。查不到时报错而不是猜测：地区错了比设置中断更糟。 */
export async function probeProxyExit(
  proxy?: ExitProxy,
  options: { endpoints?: readonly string[]; timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<FingerprintProxyExit> {
  const timeout = options.timeoutMs ?? (proxy ? 15_000 : 5_000)
  try {
    return await firstSuccess(options.endpoints ?? endpoints, EXIT_STAGGER, options.signal, async (target, signal) =>
      normalize(await fetchJson(proxy, target, timeout, signal))
    )
  } catch (error) {
    throw new Error(`无法确定${proxy ? '代理' : '本机'}出口。${errorMessage(error)}`, { cause: error })
  }
}

/**
 * 经代理（不传时直连）GET 一个地址，跟随最多 3 次跳转：拉订阅用。HTTP/1.0、不解压，`maxBytes` 超过时报错。
 * 代理这一端的错误和连通检测一样是给用户看的话。
 */
export async function proxyHttpGet(
  proxy: ExitProxy | undefined,
  target: string,
  options: { timeoutMs?: number; signal?: AbortSignal; headers?: Record<string, string>; maxBytes?: number } = {}
): Promise<{ status: number; body: Buffer }> {
  let url = target
  for (let hop = 0; ; hop += 1) {
    const response = await request(proxy, url, options.timeoutMs ?? 20_000, options.signal, {
      ...(options.headers && { headers: options.headers }),
      ...(options.maxBytes && { maxBytes: options.maxBytes }),
    })
    const location = response.headers.get('location')
    if (response.status >= 300 && response.status < 400 && location && hop < 3) {
      url = new URL(location, url).href
      continue
    }
    return { status: response.status, body: response.bytes }
  }
}

/** 连通检测的默认地址：都返回 204。两个同时请求，取先回来的，免得其中一个在代理所在地区被墙时误判。 */
const connectivityTargets = ['https://cp.cloudflare.com/generate_204', 'https://www.gstatic.com/generate_204']
/**
 * 代理能不能用、有多快：经代理请求返回 204 的地址，返回从连代理到收到响应的毫秒数，慢的那个随即断开。
 * 不通时报错，原因是给用户看的话。代理配置的检测和按分组启动时挑代理用它（docs/proxy-pool-design.md）。
 */
export async function probeProxyLatency(
  proxy: ExitProxy,
  options: { timeoutMs?: number; signal?: AbortSignal; targets?: readonly string[] } = {}
): Promise<number> {
  const timeout = options.timeoutMs ?? 10_000
  const started = performance.now()
  return firstSuccess(options.targets ?? connectivityTargets, 0, options.signal, async (target, signal) => {
    const { status } = await request(proxy, target, timeout, signal)
    // 检测设置里可以换成别的地址：2xx 都算通。
    if (!(status >= 200 && status < 300)) throw new Error(`返回状态 ${status}`)
    return Math.round(performance.now() - started)
  })
}

type QualityAnswer = {
  ip?: string; fraudScore?: number; isResidential?: boolean; isBroadcast?: boolean; asn?: number; asOrganization?: string
}
export type ProxyQuality = { ip: string; fraudScore: number; residential: boolean; broadcast: boolean; asn?: number; org?: string }
/** 出口 IP 的质量（IPPure）：欺诈分、住宅还是机房、是否广播 IP。会把出口 IP 告诉这个第三方。 */
export async function probeProxyQuality(
  proxy: ExitProxy,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<ProxyQuality> {
  const body = await fetchJson<QualityAnswer>(proxy, 'https://my.ippure.com/v1/info', options.timeoutMs ?? 15_000, options.signal)
  if (!body.ip || typeof body.fraudScore !== 'number') throw new Error('IP 质量查询没有返回结果')
  return {
    ip: body.ip,
    fraudScore: Math.max(0, Math.min(100, Math.round(body.fraudScore))),
    residential: Boolean(body.isResidential),
    broadcast: Boolean(body.isBroadcast),
    ...(typeof body.asn === 'number' && { asn: body.asn }),
    ...(body.asOrganization && { org: body.asOrganization.slice(0, 200) }),
  }
}
