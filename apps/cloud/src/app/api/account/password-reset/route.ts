import { checkSameOrigin, getAPIContext } from '../../../../services/api'
import { readAccountRequest } from '../../../../services/account-request'
import {
  passwordResetErrorResponse,
  passwordResetRequestSchema,
  requestPasswordReset,
} from '../../../../services/password-reset'
import { clientIPKey } from '../../../../services/registration-ip'
import { consumePasswordResetAttempt } from '../../../../services/registration-limits'
import { captchaVerifyParamField, humanCheckConfig, verifyHumanCheck } from '../../../../services/human-check'

const requestSchema = passwordResetRequestSchema.safeExtend({ captchaVerifyParam: captchaVerifyParamField })

export const runtime = 'nodejs'
export async function POST(request: Request) {
  try {
    checkSameOrigin(request)
    const ipKey = clientIPKey(request, 'password-reset')
    const humanCheck = humanCheckConfig()
    const { captchaVerifyParam, ...input } = requestSchema.parse(await readAccountRequest(request))
    const { req, payload } = await getAPIContext(request, false)
    // Consumed before verification, so rejected checks also count against this address.
    await consumePasswordResetAttempt(payload.db.pool, ipKey)
    await verifyHumanCheck(humanCheck, captchaVerifyParam, request.signal)
    return Response.json(await requestPasswordReset(req, input), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return passwordResetErrorResponse(error)
  }
}
