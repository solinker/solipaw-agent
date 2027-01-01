import { PRODUCT_COOKIE_PREFIX } from '../../../../../services/auth-realms'
import { generatePayloadCookie } from 'payload/shared'
import { checkSameOrigin, getAPIContext } from '../../../../../services/api'
import { readAccountRequest } from '../../../../../services/account-request'
import { activateRegistrationVerification, clearedPendingVerificationCookie, readPendingVerificationCookie } from '../../../../../services/registration-verification'
import { registrationVerificationErrorResponse } from '../../../../../services/registration-verification-response'

export const runtime = 'nodejs'
export async function POST(request: Request) {
  try {
    checkSameOrigin(request)
    const { req, payload } = await getAPIContext(request, false)
    const result = await activateRegistrationVerification(req, await readAccountRequest(request), readPendingVerificationCookie(request))
    const headers = new Headers({ 'Cache-Control': 'no-store' })
    if (result.authenticated) {
      headers.append('Set-Cookie', generatePayloadCookie({ collectionAuthConfig: payload.collections.users.config.auth, cookiePrefix: PRODUCT_COOKIE_PREFIX, token: result.token }))
      headers.append('Set-Cookie', clearedPendingVerificationCookie())
    }
    return Response.json({ verified: result.verified, authenticated: result.authenticated, desktop: result.desktop }, { headers })
  } catch (error) { return registrationVerificationErrorResponse(error) }
}
