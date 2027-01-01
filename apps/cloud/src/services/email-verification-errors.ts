import { APIError } from 'payload'
import type { APIErrorCode } from '@solipaw/contracts'
const requiredErrorToken = Symbol.for('solipaw.email-verification.required-error')

export class RegistrationVerificationRequiredError extends APIError {
  readonly [requiredErrorToken] = true
  readonly code = 'EMAIL_VERIFICATION_REQUIRED'
  constructor(readonly userID: number, readonly email: string) {
    super('请先验证邮箱后再登录', 403)
  }
}
export function isRegistrationVerificationRequiredError(error: unknown): error is RegistrationVerificationRequiredError {
  return error instanceof APIError && requiredErrorToken in error && error[requiredErrorToken] === true &&
    'userID' in error && Number.isInteger(error.userID) && 'email' in error && typeof error.email === 'string'
}

export class EmailVerificationError extends APIError {
  constructor(message: string, status: number, readonly code: APIErrorCode, readonly retryAfterSeconds?: number) {
    super(message, status)
  }
}
