import { setTimeout as delay } from 'node:timers/promises'
import { chatBrowserProfileSchema, type ChatBrowserSettings } from '@solipaw/api/desktop'

const invalid = () => new Error('本地服务返回的数据格式不兼容。')
function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
  return value as Record<string, unknown>
}

// Pin the providers' local aliases to loopback, including addresses returned by the service.
function localURL(value: unknown, protocols: string[]) {
  const url = typeof value === 'string' && URL.parse(value)
  if (!url || !protocols.includes(url.protocol) || !url.port || url.port === '0' ||
      url.username || url.password || url.hash || url.search) return null
  if (url.hostname === 'localhost' || url.hostname === 'local.adspower.net') url.hostname = '127.0.0.1'
  return url.hostname === '127.0.0.1' || url.hostname === '[::1]' ? url : null
}

export function apiOrigin(value: string) {
  const url = localURL(value, ['http:', 'https:'])
  if (!url || url.pathname !== '/') throw new Error('请填写本机 API 地址和端口，例如 http://127.0.0.1:50325。')
  return url.origin
}

async function json(url: URL, init: RequestInit) {
  const response = await fetch(url, { ...init, redirect: 'error' }).catch(() => {
    throw new Error('无法连接本地服务，请检查浏览器是否已启动并开启本地 API。')
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error('本地服务拒绝了请求，请检查 API 地址、密钥和权限。')
  }
  try {
    if (!response.body) throw invalid()
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 8 * 1024 * 1024) {
        await reader.cancel()
        throw invalid()
      }
      chunks.push(value)
    }
    return record(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  } catch {
    throw invalid()
  }
}

// AdsPower applies its request limit across all operations on the same Local API.
const queues = new Map<string, { tail: Promise<void>; last: number }>()
async function adsRequest<T>(origin: string, signal: AbortSignal, run: () => Promise<T>) {
  const queue = queues.get(origin) ?? { tail: Promise.resolve(), last: -Infinity }
  queues.set(origin, queue)
  const result = queue.tail.then(async () => {
    const wait = Math.ceil(1000 - (performance.now() - queue.last))
    if (wait > 0) await delay(wait, undefined, { signal })
    signal.throwIfAborted()
    queue.last = performance.now()
    return run()
  })
  queue.tail = result.then(() => {}, () => {})
  return result
}

async function request(settings: ChatBrowserSettings, route: string, body: Record<string, unknown>,
  signal: AbortSignal, opening = false) {
  const ads = settings.provider === 'adspower'
  const origin = apiOrigin(settings.endpoint)
  const url = new URL(route, origin)
  const status = route === '/api/v2/browser-profile/active'
  if (status) url.searchParams.set('profile_id', String(body.profile_id))
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (settings.apiKey) {
    if (ads) headers.Authorization = 'Bearer ' + settings.apiKey
    else headers['x-api-key'] = settings.apiKey
  }
  const run = async () => {
    const payload = await json(url, {
      headers, method: status ? 'GET' : 'POST', ...(!status && { body: JSON.stringify(body) }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(opening ? 120_000 : 20_000)]),
    })
    if (ads ? payload.code !== 0 : payload.success !== true)
      throw new Error('本地服务拒绝了请求，请检查 API 地址、密钥和权限。')
    return record(payload.data)
  }
  return ads ? adsRequest(origin, signal, run) : run()
}

export async function providerProfiles(settings: ChatBrowserSettings, page: number, signal: AbortSignal) {
  const ads = settings.provider === 'adspower'
  const data = ads
    ? await request(settings, '/api/v2/browser-profile/list', { page: String(page + 1), limit: '50' }, signal)
    : await request(settings, '/browser/list', { page, pageSize: 50 }, signal)
  if (!Array.isArray(data.list) || data.list.length > 50) throw invalid()
  const profiles = data.list.map(value => {
    const row = record(value)
    const id = ads ? row.profile_id : row.id
    const profile = chatBrowserProfileSchema.safeParse({
      id, name: row.name || id,
      number: String((ads ? row.profile_no : row.seq) ?? ''),
      group: String((ads ? row.group_name : row.groupName) ?? ''),
    })
    if (!profile.success) throw invalid()
    return profile.data
  })
  return { profiles, hasMore: profiles.length === 50 }
}

export async function providerSocket(settings: ChatBrowserSettings, id: string, signal: AbortSignal) {
  let socket: unknown
  if (settings.provider === 'adspower') {
    const state = await request(settings, '/api/v2/browser-profile/active', { profile_id: id }, signal)
    if (state.status !== 'Active' && state.status !== 'Inactive') throw invalid()
    const data = state.status === 'Active' ? state : await request(settings, '/api/v2/browser-profile/start', {
      profile_id: id, last_opened_tabs: '0', proxy_detection: '0', password_filling: '0', password_saving: '0',
      cdp_mask: '1', delete_cache: '0',
    }, signal, true)
    socket = record(data.ws).puppeteer
  } else {
    if (/^\d+$/.test(id)) throw invalid()
    const data = await request(settings, '/browser/open', { id, queue: true }, signal, true)
    socket = data.ws
    if ((socket == null || socket === '') && typeof data.http === 'string') {
      // Resolve HTTP discovery here so a second, unvalidated address cannot escape loopback.
      const origin = apiOrigin(data.http.includes('://') ? data.http : 'http://' + data.http)
      const version = await json(new URL('/json/version', origin), {
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      })
      socket = version.webSocketDebuggerUrl
    }
  }
  const url = localURL(socket, ['ws:', 'wss:'])
  if (!url || !/^\/devtools\/browser\/[\w-]+$/.test(url.pathname)) throw invalid()
  return url.href
}
