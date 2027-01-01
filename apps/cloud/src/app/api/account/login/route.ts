import { PRODUCT_COOKIE_PREFIX } from '../../../../services/auth-realms'
import { APIError } from 'payload'
import { generatePayloadCookie } from 'payload/shared'
import { apiError, checkSameOrigin, getAPIContext } from '../../../../services/api'
import { readAccountRequest } from '../../../../services/account-request'
import { loginAccount, loginInput } from '../../../../services/account-login'
import { isRegistrationVerificationRequiredError } from '../../../../services/email-verification-errors'
import { createPendingVerificationSession } from '../../../../services/registration-verification'
import { clientIPKey } from '../../../../services/registration-ip'
import {
  AttemptRateLimitError,
  attemptRateLimitResponse,
  checkLoginAttempts,
  recordLoginFailure,
} from '../../../../services/registration-limits'
import { captchaVerifyParamField, humanCheckConfig, verifyHumanCheck } from '../../../../services/human-check'

const loginRequestSchema = loginInput.safeExtend({ captchaVerifyParam: captchaVerifyParamField })

export const runtime = 'nodejs'
export async function POST(request: Request) {
  try {
    checkSameOrigin(request)
    const ipKey = clientIPKey(request, 'login')
    const { captchaVerifyParam, ...input } = loginRequestSchema.parse(await readAccountRequest(request))
    const { req, payload } = await getAPIContext(request, false)
    const pool = payload.db.pool
    // Sign-ins pass without human verification until this address has failed a few times (docs/registration-security.md).
    const { humanCheckRequired } = await checkLoginAttempts(pool, ipKey)
    if (humanCheckRequired) await verifyHumanCheck(humanCheckConfig(), captchaVerifyParam, request.signal)
    let result
    try {
      result = await loginAccount(req, input)
    } catch (error) {
      if (!isRegistrationVerificationRequiredError(error)) {
        // Wrong credentials and locked accounts count against this address; service faults do not.
        if (error instanceof APIError && error.status < 500) await recordLoginFailure(pool, ipKey)
        throw error
      }
      const pending = await createPendingVerificationSession(req, error.userID)
      return Response.json(
        { verificationRequired: true, ...pending.status },
        { headers: { 'Cache-Control': 'no-store', 'Set-Cookie': pending.cookie } },
      )
    }
    if (!result.user || !result.token) throw new APIError('登录服务暂时不可用，请稍后重试', 503)
    const cookie = generatePayloadCookie({
      collectionAuthConfig: payload.collections.users.config.auth,
      cookiePrefix: PRODUCT_COOKIE_PREFIX,
      token: result.token,
    })
    return Response.json(
      { user: { id: result.user.id }, exp: result.exp },
      {
        headers: { 'Cache-Control': 'no-store', 'Set-Cookie': cookie },
      }
    )
  } catch (error) {
    if (error instanceof AttemptRateLimitError) return attemptRateLimitResponse(error)
    return apiError(error)
  }
}

