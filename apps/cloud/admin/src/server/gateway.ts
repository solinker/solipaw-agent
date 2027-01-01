
// 同一台开发机的后台切换 Cloud 时，不能把上一个环境的会话转发给新环境。
const scope = process.env.NODE_ENV === 'development' && process.env.SOLIPAW_DEV_SCOPE
export const sessionCookie = scope ? `solipaw-ops-session-${scope}` : 'solipaw-ops-session'

const payload = '/api/admin/payload'
const paths: ReadonlyArray<{ path: RegExp; methods: string }> = [
  { path: /^users(\/[1-9]\d*)?$/, methods: 'GET' },
  { path: /^devices(\/[a-f0-9-]{36})?$/, methods: 'GET' },
  { path: /^(browser-kernels|fingerprint-gpus)$/, methods: 'GET POST' },
  { path: /^(browser-kernels|fingerprint-gpus)\/[1-9]\d*$/, methods: 'GET PATCH' },
  { path: /^globals\/desktop-rollout$/, methods: 'GET POST' },
  { path: /^admin\/(fingerprint-quotas|browser-licenses|ai-catalog)$/, methods: 'GET POST' },
  { path: /^admin\/catalog\/(browser-kernels|fingerprint-gpus)\/[1-9]\d*$/, methods: 'GET DELETE' },
]

export function managementPath(method: string, segments: string[]) {
  if (!segments.every(segment => /^[a-z\d-]+$/.test(segment))) return null
  const path = segments.join('/')
  if (!paths.some(rule => rule.path.test(path) && rule.methods.split(' ').includes(method))) return null
  return (path.startsWith('admin/') ? '/api' : payload) + '/' + path
}

function configuredOrigin(value: string | undefined, fallback?: string) {
  if (!value && !fallback) throw new Error('后台服务地址尚未配置')
  const url = new URL(value || fallback!)
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== url.href.slice(0, -1))
    throw new Error('后台服务地址必须是 HTTP(S) 源地址')
  return url.origin
}

const loopbackHosts = ['localhost', '127.0.0.1', '[::1]']

/** 开发环境下，同端口的回环地址（localhost / 127.0.0.1 / [::1]）视为同一来源，便于用不同主机名打开后台。 */
function sameLoopbackOrigin(requested: string, expected: string) {
  try {
    const a = new URL(requested), b = new URL(expected)
    return a.protocol === b.protocol && a.port === b.port && loopbackHosts.includes(a.hostname) && loopbackHosts.includes(b.hostname)
  } catch {
    return false
  }
}

export function checkOrigin(request: Request) {
  const development = process.env.NODE_ENV !== 'production'
  const origin = configuredOrigin(process.env.ADMIN_PUBLIC_ORIGIN, development ? new URL(request.url).origin : undefined)
  const requested = request.headers.get('origin')
  if (requested === origin) return true
  return development && requested !== null && sameLoopbackOrigin(requested, origin)
}

export function backend(path: string, { method = 'GET', token, body, signal }: {
  method?: string; token?: string; body?: string; signal?: AbortSignal
} = {}) {
  const origin = configuredOrigin(process.env.ADMIN_WEB_ORIGIN,
    process.env.NODE_ENV !== 'production' ? 'http://127.0.0.1:3000' : undefined)
  const url = new URL(origin + path)
  const headers = new Headers({ Accept: 'application/json' })
  if (method !== 'GET') headers.set('Origin', configuredOrigin(process.env.ADMIN_WEB_PUBLIC_ORIGIN, origin))
  if (token) headers.set('Authorization', 'Bearer ' + token)
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  return fetch(url, {
    method, headers, body, redirect: 'error', cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(35_000)]) : AbortSignal.timeout(35_000),
  })
}

export const privateHeaders = { 'Cache-Control': 'private, no-store' }
export const problem = (error: string, status: number) => Response.json({ error }, { status, headers: privateHeaders })

export function sessionOptions() {
  const localOrigin = process.env.ADMIN_PUBLIC_ORIGIN
  const origin = localOrigin ? new URL(localOrigin) : null
  const localHttp = origin?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  return { httpOnly: true, secure: process.env.NODE_ENV === 'production' && !localHttp, sameSite: 'strict' as const, path: '/' }
}

/**
 * Cloud 服务失败时返回 502。原因写入后台服务端日志；开发环境下一并显示在页面上，
 * 便于区分 Cloud 未启动、地址配置错误、响应超时和 Cloud 自身报错（如开发服务器编译失败）。
 */
export function unavailable(message: string, cause: unknown) {
  const reason = failureReason(cause)
  console.error(`[admin] ${message}：${reason}`)
  return problem(process.env.NODE_ENV === 'production' ? message : `${message}（${reason}）`, 502)
}

export function failureReason(cause: unknown) {
  if (cause instanceof Response) return `Cloud 服务返回 HTTP ${cause.status}，请查看 Cloud 服务日志`
  if (cause instanceof DOMException && cause.name === 'TimeoutError') return 'Cloud 服务响应超时'
  if (cause instanceof DOMException && cause.name === 'AbortError') return '请求已取消'
  const code = cause instanceof Error ? (cause.cause as { code?: unknown } | undefined)?.code : undefined
  if (code === 'ECONNREFUSED') return '无法连接 Cloud 服务，请确认它已启动且 ADMIN_WEB_ORIGIN 正确'
  return cause instanceof Error ? cause.message : String(cause)
}
