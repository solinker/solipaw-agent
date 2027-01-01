import { APIError } from 'payload'
import { apiError, checkSameOrigin, getAPIContext } from '@/services/api'
import { readAccountRequest } from '@/services/account-request'
import {
  authorizeGoogleLogin,
  callbackGoogleLogin,
  cancelGoogleLogin,
  finishGoogleLogin,
  googleBrowserStatus,
  googleSessionCookie,
  startGoogleLogin,
  GoogleRegistrationEmailDomainError,
  GoogleRegistrationRequiredError,
  GoogleEmailResendCooldownError,
  verifyGoogleEmail,
} from '@/services/google-login'
import { googleOAuthConfig } from '@/services/google-oauth'
import { RegistrationRateLimitError } from '@/services/registration-limits'

export const runtime = 'nodejs'
type Context = { params: Promise<{ action: string }> }
function failure(error: unknown) {
  const response = apiError(error)
  response.headers.set('Cache-Control', 'no-store')
  if (
    error instanceof RegistrationRateLimitError ||
    error instanceof GoogleEmailResendCooldownError
  )
    response.headers.set('Retry-After', String(error.retryAfterSeconds))
  return response
}
export async function GET(request: Request, context: Context) {
  const { action } = await context.params
  try {
    const { req } = await getAPIContext(request, false)
    const params = new URL(request.url).searchParams
    if (action === 'authorize') {
      const result = await authorizeGoogleLogin(
        req,
        params.get('id') || '',
        params.get('ticket') || ''
      )
      return new Response(null, {
        status: 303,
        headers: {
          Location: result.url,
          'Set-Cookie': result.cookie,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        },
      })
    }
    if (action === 'callback') {
      const id = await callbackGoogleLogin(req, request)
      try {
        const result = await finishGoogleLogin(req, request, { id })
        const headers = new Headers({
          Location: googleOAuthConfig().origin + result.next,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        })
        if ('accessToken' in result) {
          headers.append('Set-Cookie', googleSessionCookie(req, result.accessToken))
        }
        return new Response(null, { status: 303, headers })
      } catch (error) {
        if (error instanceof GoogleRegistrationRequiredError)
          return new Response(null, {
            status: 303,
            headers: {
              Location: '/auth/google?id=' + id,
              'Cache-Control': 'no-store',
              'Referrer-Policy': 'no-referrer',
            },
          })
        // Anything else ends this attempt, so a desktop waiting on it learns at once.
        await cancelGoogleLogin(req, id)
        throw error
      }
    }
    if (action === 'status')
      return Response.json(await googleBrowserStatus(req, request, params.get('id') || ''), {
        headers: { 'Cache-Control': 'no-store' },
      })
    throw new APIError('接口不存在', 404)
  } catch (error) {
    if (action === 'callback') {
      const reason = error instanceof GoogleRegistrationEmailDomainError ? 'email-domain' : 'failed'
      return new Response(null, {
        status: 303,
        headers: {
          Location: '/auth/google?error=' + reason,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        },
      })
    }
    return failure(error)
  }
}
export async function POST(request: Request, context: Context) {
  try {
    // Browsers always send Origin with these POSTs and a foreign one is refused. The desktop core sends none: it is
    // not a browser and carries no cookies, so it cannot be the victim of a cross-site request.
    checkSameOrigin(request)
    const { action } = await context.params
    const { req } = await getAPIContext(request, false)
    const input = await readAccountRequest(request)
    if (action === 'start')
      return Response.json(await startGoogleLogin(req, request, input), {
        headers: { 'Cache-Control': 'no-store' },
      })
    if (action === 'verify')
      return Response.json(await verifyGoogleEmail(req, input), {
        headers: { 'Cache-Control': 'no-store' },
      })
    if (action === 'finish') {
      const result = await finishGoogleLogin(req, request, input)
      const headers = new Headers({ 'Cache-Control': 'no-store' })
      if ('accessToken' in result && typeof result.accessToken === 'string') {
        headers.append('Set-Cookie', googleSessionCookie(req, result.accessToken))
      }
      // Tokens and pending cookies are transport-only, never returned to the renderer.
      return Response.json(
        {
          next: result.next,
          verificationRequired:
            'verificationRequired' in result && result.verificationRequired === true,
        },
        { headers }
      )
    }
    throw new APIError('接口不存在', 404)
  } catch (error) {
    return failure(error)
  }
}
