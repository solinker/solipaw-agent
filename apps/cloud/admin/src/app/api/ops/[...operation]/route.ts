import { cookies } from 'next/headers'
import { backend, checkOrigin, managementPath, privateHeaders, problem, sessionCookie, unavailable } from '@/server/gateway'

async function handle(request: Request, context: { params: Promise<{ operation: string[] }> }) {
  const { operation } = await context.params
  const path = managementPath(request.method, operation)
  if (!path) return problem('此后台操作未开放', 404)
  try {
    if (request.method !== 'GET' && !checkOrigin(request)) return problem('请求来源不被允许', 403)
    const token = (await cookies()).get(sessionCookie)?.value
    if (!token) return problem('请重新登录运营后台', 401)

    let body: string | undefined
    if (request.method === 'POST' || request.method === 'PATCH') {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return problem('请求必须为 JSON', 415)
      const raw = await request.text()
      if (Buffer.byteLength(raw) > 256 * 1024) return problem('请求过大', 413)
      body = raw
    }
    const upstream = await backend(path + new URL(request.url).search, {
      method: request.method, token, body, signal: request.signal,
    })
    if (upstream.status >= 500) return unavailable('管理服务暂时不可用，请稍后重试', upstream)
    const contentType = upstream.headers.get('content-type')?.split(';')[0]
    if (contentType !== 'application/json') {
      return problem('管理服务返回了无法读取的响应', 502)
    }
    const headers = new Headers({ ...privateHeaders, 'Content-Type': contentType })
    return new Response(upstream.body, { status: upstream.status, headers })
  } catch (error) {
    return unavailable('管理服务暂时不可用，请稍后重试', error)
  }
}

export const GET = handle
export const POST = handle
export const PATCH = handle
export const DELETE = handle
