import { APIError } from 'payload'
import { apiError, checkSameOrigin, getAPIContext } from '@/services/api'
import { readAccountRequest } from '@/services/account-request'
import {
  approveDesktopHandoff,
  cancelDesktopLogin,
  claimDesktopHandoff,
  completeDesktopLogin,
  launchDesktopHandoff,
} from '@/services/desktop-login'

export const runtime = 'nodejs'
type Context = { params: Promise<{ action: string }> }
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }

/** The desktop opens this in the system browser; the browser's own session approves the desktop's challenge. */
export async function GET(request: Request, context: Context) {
  try {
    if ((await context.params).action !== 'approve') throw new APIError('接口不存在', 404)
    const { req } = await getAPIContext(request, false)
    return new Response(null, { status: 303, headers: { ...headers, Location: await approveDesktopHandoff(req, request) } })
  } catch {
    return new Response(null, { status: 303, headers: { ...headers, Location: '/auth/desktop?error=failed' } })
  }
}

export async function POST(request: Request, context: Context) {
  try {
    checkSameOrigin(request)
    const { action } = await context.params
    const { req } = await getAPIContext(request, false)
    // `launch` is a browser mutation: it needs a real same-origin request, not an absent Origin.
    if (action === 'launch') {
      const origin = request.headers.get('origin')
      if (!origin || origin !== new URL(process.env.NEXT_PUBLIC_SERVER_URL || request.url).origin)
        throw new APIError('请求来源不被允许', 403)
      return Response.json(await launchDesktopHandoff(req), { headers })
    }
    const input = await readAccountRequest(request)
    if (action === 'claim') return Response.json(await claimDesktopHandoff(req, request, input), { headers })
    if (action === 'complete') return Response.json(await completeDesktopLogin(req, input), { headers })
    if (action === 'cancel') return Response.json(await cancelDesktopLogin(req, input), { headers })
    throw new APIError('接口不存在', 404)
  } catch (error) {
    const response = apiError(error)
    response.headers.set('Cache-Control', 'no-store')
    return response
  }
}
