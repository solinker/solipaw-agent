/** 启动页在这个配置的浏览器里读到的值，就是网站看到的值。只在浏览器里调用。 */

export type ExitInfo = {
  ip: string
  /** ISO 3166-1 两位大写。 */
  country?: string
  region?: string
  city?: string
  postal?: string
  org?: string
  timezone?: string
  latitude?: number
  longitude?: number
  source: string
}

type Source = { name: string; url: string; read(body: Record<string, unknown>): Omit<ExitInfo, 'source'> }
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)
const number = (value: unknown) => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value ? Number(value) : NaN
  return Number.isFinite(parsed) ? parsed : undefined
}

/** 与客户端检测出口（engine 的 `probeProxyExit`）用同两家，`next.config.ts` 的 `/start` 只放行这两个地址。 */
export const exitSources: Source[] = [
  {
    name: 'ipinfo.io',
    url: 'https://ipinfo.io/json',
    read(body) {
      const [latitude, longitude] = String(body.loc ?? '').split(',')
      return {
        ip: String(body.ip ?? ''),
        country: text(body.country)?.toUpperCase(),
        region: text(body.region),
        city: text(body.city),
        postal: text(body.postal),
        org: text(body.org),
        timezone: text(body.timezone),
        latitude: number(latitude),
        longitude: number(longitude),
      }
    },
  },
  {
    name: 'ipwho.is',
    url: 'https://ipwho.is/',
    read(body) {
      if (body.success === false) throw new Error(text(body.message) ?? 'no data')
      const connection = (body.connection ?? {}) as Record<string, unknown>
      const timezone = (body.timezone ?? {}) as Record<string, unknown>
      return {
        ip: String(body.ip ?? ''),
        country: text(body.country_code)?.toUpperCase(),
        region: text(body.region),
        city: text(body.city),
        postal: text(body.postal),
        org: [connection.asn ? `AS${connection.asn}` : '', text(connection.isp) ?? text(connection.org) ?? '']
          .filter(Boolean).join(' ') || undefined,
        timezone: text(timezone.id),
        latitude: number(body.latitude),
        longitude: number(body.longitude),
      }
    },
  },
]

export class ExitLookupError extends Error {
  constructor(readonly failures: string[]) {
    super(failures.join('；'))
  }
}

async function getJson(url: string, signal: AbortSignal) {
  const timeout = AbortSignal.timeout(10_000)
  const response = await fetch(url, {
    cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.any([signal, timeout]),
  }).catch((error: unknown) => {
    throw new Error(timeout.aborted ? 'timeout' : error instanceof Error ? error.message : String(error))
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return (await response.json()) as Record<string, unknown>
}

/** 请求走这个浏览器的代理，查到的就是网站看到的出口。 */
export async function lookupExit(signal: AbortSignal): Promise<ExitInfo> {
  const failures: string[] = []
  for (const source of exitSources) {
    try {
      const exit = source.read(await getJson(source.url, signal))
      if (!exit.ip) throw new Error('no ip')
      return { ...exit, source: source.name }
    } catch (error) {
      if (signal.aborted) throw error
      failures.push(`${source.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  throw new ExitLookupError(failures)
}

/** WebRTC 经 STUN 暴露的公网地址；没有暴露时是空数组，网页不能用 WebRTC 时是 null。 */
export function webrtcAddresses(timeout = 4000): Promise<string[] | null> {
  if (typeof RTCPeerConnection !== 'function') return Promise.resolve(null)
  return new Promise((resolve) => {
    const found = new Set<string>()
    let connection: RTCPeerConnection
    try {
      connection = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
    } catch {
      return resolve(null)
    }
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      connection.close()
      resolve([...found])
    }
    const timer = setTimeout(finish, timeout)
    connection.onicecandidate = (event) => {
      if (!event.candidate) return finish()
      const { candidate, type, address } = event.candidate
      if ((type ?? /typ (\w+)/.exec(candidate)?.[1]) !== 'srflx') return
      const ip = address ?? candidate.split(' ')[4]
      if (ip) found.add(ip)
    }
    connection.createDataChannel('probe')
    connection.createOffer().then((offer) => connection.setLocalDescription(offer)).catch(finish)
  })
}

export type BrowserFingerprint = {
  browser: string
  os: string
  userAgent: string
  languages: string[]
  timezone: string
  doNotTrack: boolean
  screen: string
  availableScreen: string
  pixelRatio: number
  colorDepth: number
  cores?: number
  memory?: number
  touchPoints: number
  dark: boolean
  architecture?: string
  webglVendor?: string
  webglRenderer?: string
  canvas?: string
}

type HighEntropy = {
  platform?: string
  platformVersion?: string
  architecture?: string
  bitness?: string
  fullVersionList?: { brand: string; version: string }[]
}

export function osName(hints: HighEntropy | null, fallback: string) {
  if (!hints?.platform) return fallback
  const version = hints.platformVersion ?? ''
  if (hints.platform === 'Windows') {
    const major = Number(version.split('.')[0])
    return major >= 13 ? 'Windows 11' : major > 0 ? 'Windows 10' : 'Windows'
  }
  if (hints.platform === 'macOS') return `macOS ${version.replace(/(\.0)+$/, '')}`.trim()
  return `${hints.platform} ${version}`.trim()
}
export function browserVersion(hints: HighEntropy | null, userAgent: string) {
  const list = hints?.fullVersionList ?? []
  const brand = list.find((item) => item.brand === 'Google Chrome') ?? list.find((item) => item.brand === 'Chromium')
  if (brand) return `${brand.brand} ${brand.version}`
  return /Chrome\/([\d.]+)/.exec(userAgent)?.[0]?.replace('/', ' ') ?? userAgent
}

function webgl() {
  try {
    const gl = document.createElement('canvas').getContext('webgl')
    if (!gl) return {}
    const debug = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      webglVendor: String(gl.getParameter(debug ? debug.UNMASKED_VENDOR_WEBGL : gl.VENDOR)),
      webglRenderer: String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
    }
  } catch {
    return {}
  }
}

/** 画一段固定内容取摘要：配置的 Canvas 噪声让不同配置得到不同的值，同一配置每次相同。 */
async function canvasDigest() {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 60
    const context = canvas.getContext('2d')
    if (!context) return undefined
    context.textBaseline = 'top'
    context.font = '16px Arial'
    context.fillStyle = '#f60'
    context.fillRect(100, 1, 62, 20)
    context.fillStyle = '#069'
    context.fillText('solipaw start 😀', 2, 15)
    context.fillStyle = 'rgba(102, 204, 0, 0.7)'
    context.fillText('solipaw start 😀', 4, 17)
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canvas.toDataURL())))
    return Array.from(bytes.slice(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    return undefined
  }
}

export async function readFingerprint(): Promise<BrowserFingerprint> {
  const agent = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(hints: string[]): Promise<HighEntropy> } }).userAgentData
  const hints = await agent?.getHighEntropyValues(['platformVersion', 'fullVersionList', 'architecture', 'bitness']).catch(() => null) ?? null
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  return {
    browser: browserVersion(hints, navigator.userAgent),
    os: osName(hints, navigator.platform),
    userAgent: navigator.userAgent,
    languages: [...navigator.languages],
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    doNotTrack: navigator.doNotTrack === '1',
    screen: `${screen.width} × ${screen.height}`,
    availableScreen: `${screen.availWidth} × ${screen.availHeight}`,
    pixelRatio: window.devicePixelRatio,
    colorDepth: screen.colorDepth,
    ...(navigator.hardwareConcurrency && { cores: navigator.hardwareConcurrency }),
    ...(memory && { memory }),
    touchPoints: navigator.maxTouchPoints,
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
    ...(hints?.architecture && { architecture: `${hints.architecture}${hints.bitness ? ` ${hints.bitness}-bit` : ''}` }),
    ...webgl(),
    canvas: await canvasDigest(),
  }
}
