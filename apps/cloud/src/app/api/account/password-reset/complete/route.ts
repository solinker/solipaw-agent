import { generatePayloadCookie } from 'payload/shared'
import { PRODUCT_COOKIE_PREFIX } from '../../../../../services/auth-realms'
import { checkSameOrigin, getAPIContext } from '../../../../../services/api'
import { readAccountRequest } from '../../../../../services/account-request'
import { completePasswordReset, passwordResetErrorResponse } from '../../../../../services/password-reset'

export const runtime = 'nodejs'
export async function POST(request: Request) {
  try {
    checkSameOrigin(request)
    const { req, payload } = await getAPIContext(request, false)
    const { token } = await completePasswordReset(req, await readAccountRequest(request))
    const cookie = generatePayloadCookie({ collectionAuthConfig: payload.collections.users.config.auth, cookiePrefix: PRODUCT_COOKIE_PREFIX, token })
    return Response.json({ authenticated: true }, { headers: { 'Cache-Control': 'no-store', 'Set-Cookie': cookie } })
  } catch (error) {
    return passwordResetErrorResponse(error)
  }
}
