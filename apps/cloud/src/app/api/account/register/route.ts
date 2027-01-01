import { APIError, ValidationError } from 'payload'
import { ZodError } from 'zod'
import { errorResponse } from '../../../../services/api-errors'
import { checkSameOrigin, getAPIContext } from '../../../../services/api'
import {
  registerAccount,
  registrationSchema,
  RegistrationEmailConflictError,
} from '../../../../services/register'
import { registrationIPKey } from '../../../../services/registration-ip'
import {
  consumeRegistrationAttempt,
  RegistrationRateLimitError,
} from '../../../../services/registration-limits'
import { readAccountRequest } from '../../../../services/account-request'
import {
  captchaVerifyParamField,
  humanCheckConfig,
  HumanCheckError,
  verifyHumanCheck,
} from '../../../../services/human-check'

const registrationRequestSchema = registrationSchema.safeExtend({ captchaVerifyParam: captchaVerifyParamField })

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  try {
    checkSameOrigin(request)
    const ipKey = registrationIPKey(request)
    const humanCheck = humanCheckConfig()
    const { payload, req } = await getAPIContext(request, false)
    await consumeRegistrationAttempt(payload.db.pool, ipKey)
    const { captchaVerifyParam, ...input } = registrationRequestSchema.parse(
      await readAccountRequest(request)
    )
    await verifyHumanCheck(humanCheck, captchaVerifyParam, request.signal)
    const { pendingCookie, ...result } = await registerAccount(payload, req, input)
    headers.append('Set-Cookie', pendingCookie)
    // A share link attributes one signup per browser.
    return Response.json(result, { status: 201, headers })
  } catch (error) {
    if (error instanceof RegistrationRateLimitError) {
      headers.set('Retry-After', String(error.retryAfterSeconds))
      return errorResponse(error.message, 429, {
        headers,
        details: { retryAfterSeconds: error.retryAfterSeconds },
      })
    }
    if (error instanceof RegistrationEmailConflictError)
      return errorResponse(error.message, 409, { headers })
    if (error instanceof HumanCheckError)
      return errorResponse(error.message, error.status, { headers, code: error.code })
    if (error instanceof ZodError) {
      const issue = error.issues[0]
      const message =
        issue && ['custom', 'too_small', 'too_big', 'invalid_format'].includes(issue.code)
          ? issue.message
          : '请检查邮箱、密码和确认密码的填写格式'
      return errorResponse(message, 400, { headers })
    }
    if (error instanceof ValidationError)
      return errorResponse('注册信息校验失败，请检查后重试', 400, { headers })
    if (error instanceof APIError)
      return errorResponse(
        error.status < 500 ? error.message : '注册服务暂时不可用，请稍后重试',
        error.status >= 500 ? 503 : error.status,
        { headers }
      )
    return errorResponse('注册服务暂时不可用，请稍后重试', 503, { headers })
  }
}
