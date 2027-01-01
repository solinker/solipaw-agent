import { checkSameOrigin, getAPIContext } from '../../../../../services/api'
import { readPendingVerificationCookie, resendRegistrationVerification } from '../../../../../services/registration-verification'
import { registrationVerificationErrorResponse } from '../../../../../services/registration-verification-response'

export const runtime = 'nodejs'
export async function POST(request: Request) {
  try {
    checkSameOrigin(request)
    const { req } = await getAPIContext(request, false)
    return Response.json(await resendRegistrationVerification(req, readPendingVerificationCookie(request)), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) { return registrationVerificationErrorResponse(error) }
}
