import { APIError } from 'payload'
import { getAPIContext, apiError, checkSameOrigin } from '@/services/api'
import { readAccountRequest } from '@/services/account-request'
import { authorizeGitHub, callbackGitHub, startGitHubLogin } from '@/services/github-login'

export const runtime = 'nodejs'
type Context = { params: Promise<{ action: string }> }
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }

export async function POST(request: Request, context: Context) {
  try {
    checkSameOrigin(request)
    if ((await context.params).action !== 'start') throw new APIError('接口不存在', 404)
    const { req } = await getAPIContext(request, false)
    return Response.json(await startGitHubLogin(req, request, await readAccountRequest(request)), { headers })
  } catch (error) {
    return apiError(error)
  }
}

export async function GET(request: Request, context: Context) {
  const { action } = await context.params
  try {
    const { req } = await getAPIContext(request, false)
    if (action === 'authorize') {
      const result = await authorizeGitHub(req, new URL(request.url).searchParams)
      return new Response(null, { status: 303, headers: { ...headers, Location: result.url, 'Set-Cookie': result.cookie } })
    }
    if (action === 'callback') {
      return new Response(null, { status: 303, headers: { ...headers, Location: await callbackGitHub(req, request) } })
    }
    throw new APIError('接口不存在', 404)
  } catch (error) {
    if (action === 'callback')
      return new Response(null, { status: 303, headers: { ...headers, Location: '/auth/desktop?error=github' } })
    return apiError(error)
  }
}
