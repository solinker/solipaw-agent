import { APIError } from 'payload'
import { ZodError } from 'zod'
import { EmailVerificationError } from './email-verification-errors'
import { apiError } from './api'
import { errorResponse } from './api-errors'
import { AccountRequestError } from './account-request'
import { DatabaseSchemaError } from './database-schema'

export function registrationVerificationErrorResponse(error: unknown) {
  if (error instanceof DatabaseSchemaError) return apiError(error)
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (error instanceof EmailVerificationError) {
    if (error.retryAfterSeconds) headers.set('Retry-After', String(error.retryAfterSeconds))
    return errorResponse(error.message, error.status, { headers, code: error.code,
      details: error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : undefined })
  }
  if (error instanceof ZodError)
    return errorResponse('验证链接或密码格式不正确', 400, { headers, code: 'VERIFICATION_LINK_INVALID' })
  if (error instanceof AccountRequestError) return errorResponse(error.message, error.status, { headers })
  if (error instanceof APIError)
    return errorResponse(error.status >= 500 ? '邮箱验证服务暂时不可用，请稍后重试' : error.status === 401 ? '密码不正确或账号暂时锁定' : error.message, error.status >= 500 ? 503 : error.status, { headers })
  return errorResponse('邮箱验证服务暂时不可用，请稍后重试', 503, { headers })
}
