import { cookies } from 'next/headers'
import { backend, checkOrigin, privateHeaders, problem, sessionCookie, sessionOptions, unavailable } from '@/server/gateway'

export async function POST(request: Request) {
  try {
    if (!checkOrigin(request)) return problem('请求来源不被允许', 403)
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return problem('请求必须为 JSON', 415)
    const raw = await request.text()
    if (raw.length > 4096) return problem('请求过大', 413)
    let input
    try {
      input = JSON.parse(raw)
    } catch {
      return problem('请求必须为有效 JSON', 400)
    }
    if (typeof input?.email !== 'string' || input.email.length > 254 ||
      typeof input.password !== 'string' || input.password.length < 1 || input.password.length > 128) {
      return problem('请输入管理员邮箱和密码', 400)
    }
    const response = await backend('/api/admin/payload/admin-users/login', {
      method: 'POST', body: JSON.stringify({ email: input.email.trim(), password: input.password }), signal: request.signal,
    })
    if (response.status === 429) return problem('尝试次数过多，请稍后再试', 429)
    if (response.status >= 500) return unavailable('登录服务暂时不可用', response)
    if (!response.ok) return problem('登录失败，请核对管理员账号和密码', 401)
    const { token, user, exp } = await response.json()
    if (typeof token !== 'string' || token.length > 3500 || user?.collection !== 'admin-users' || typeof exp !== 'number')
      return problem('登录服务返回了无效会话', 502)
    ;(await cookies()).set(sessionCookie, token, { ...sessionOptions(), expires: new Date(exp * 1000) })
    return Response.json({ ok: true }, { headers: privateHeaders })
  } catch (error) {
    return unavailable('登录服务暂时不可用', error)
  }
}

export async function DELETE(request: Request) {
  try {
    if (!checkOrigin(request)) return problem('请求来源不被允许', 403)
    const store = await cookies()
    const token = store.get(sessionCookie)?.value
    if (token) {
      const response = await backend('/api/admin/payload/admin-users/logout', { method: 'POST', token, signal: request.signal })
      if (!response.ok && response.status !== 401 && response.status !== 403) return unavailable('暂时无法安全退出，请重试', response)
    }
    store.set(sessionCookie, '', { ...sessionOptions(), maxAge: 0 })
    return Response.json({ ok: true }, { headers: privateHeaders })
  } catch (error) {
    return unavailable('暂时无法安全退出，请重试', error)
  }
}
