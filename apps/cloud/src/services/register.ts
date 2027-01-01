import { APIError, ValidationError, type Payload, type PayloadRequest } from 'payload'
import { z } from 'zod'
import { desktopChallengeSchema } from '@solipaw/contracts'
import { newPasswordSchema, passwordConfirmationSchema } from '../lib/password-policy'
import { isRegistrationEmailAllowed, unsupportedRegistrationEmail } from '../lib/registration-email-domain'
import { deliverRegistrationVerification, prepareRegistrationVerification } from './registration-verification'

export const registrationSchema = z
  .strictObject({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email({ error: '请输入有效邮箱' }).max(254, '邮箱地址过长'))
      .refine(isRegistrationEmailAllowed, unsupportedRegistrationEmail),
    password: newPasswordSchema,
    confirmPassword: passwordConfirmationSchema,
    /** SHA-256 of the verifier a desktop keeps to receive its own session after the email is verified. */
    desktopChallenge: desktopChallengeSchema.optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: '两次输入的密码不一致',
    path: ['confirmPassword'],
  })

export class RegistrationEmailConflictError extends APIError {
  constructor() {
    super('该邮箱已注册，请直接登录', 409)
  }
}

export function duplicateEmail(error: unknown): boolean {
  if (error instanceof ValidationError && error.data.collection === 'users' &&
      error.data.errors.length === 1 && error.data.errors[0]!.path === 'email') return true
  let cause = error
  for (let depth = 0; depth < 4 && cause && typeof cause === 'object'; depth++) {
    if (
      'code' in cause &&
      cause.code === '23505' &&
      'constraint' in cause &&
      cause.constraint === 'users_email_idx'
    )
      return true
    cause = 'cause' in cause ? cause.cause : undefined
  }
  return false
}

/** Caller owns the transaction and the server-only provisioning context. */
export async function provisionPersonalAccount(payload: Payload, req: PayloadRequest, data: {
  name: string; email: string; password: string; emailVerified: boolean
  googleSub?: string; googleEmail?: string; googleLinkedAt?: string
}) {
  const user = await payload.create({ collection: 'users', req, overrideAccess: true,
    data })
  return user
}

export async function registerAccount(payload: Payload, req: PayloadRequest, input: unknown) {
  const { email, password, desktopChallenge } = registrationSchema.parse(input)
  const name = email.slice(0, email.lastIndexOf('@')).slice(0, 80)
  const transactionID = await payload.db.beginTransaction()
  if (!transactionID) throw new APIError('数据库不支持账户创建事务', 503)
  req.transactionID = transactionID
  req.context.provisionAccount = true
  let created: { id: number; name: string; email: string }
  let verification: Awaited<ReturnType<typeof prepareRegistrationVerification>>
  try {
    const user = await provisionPersonalAccount(payload, req, { name, email, password, emailVerified: false })
    verification = await prepareRegistrationVerification(req, user.id, email, desktopChallenge)
    await payload.db.commitTransaction(transactionID)
    created = { id: user.id, name: user.name, email: user.email }
  } catch (error) {
    await payload.db.rollbackTransaction(transactionID)
    if (duplicateEmail(error)) throw new RegistrationEmailConflictError()
    throw error
  } finally {
    delete req.transactionID
    delete req.context.provisionAccount
  }
  const emailSent = await deliverRegistrationVerification(req, verification)
  return { user: created, email, emailSent, retryAfterSeconds: 60, pendingCookie: verification.pendingCookie }
}
