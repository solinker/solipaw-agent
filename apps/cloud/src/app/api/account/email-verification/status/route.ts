import { getAPIContext } from '../../../../../services/api'
import { readPendingVerificationCookie, readRegistrationVerification } from '../../../../../services/registration-verification'
import { registrationVerificationErrorResponse } from '../../../../../services/registration-verification-response'

export const runtime = 'nodejs'
export async function GET(request: Request) {
  try {
    const { req } = await getAPIContext(request, false)
    return Response.json(await readRegistrationVerification(req, readPendingVerificationCookie(request)), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) { return registrationVerificationErrorResponse(error) }
}
