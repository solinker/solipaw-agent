import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import { APIError, type PayloadRequest } from 'payload'
import { z, ZodError } from 'zod'
import { newPasswordSchema, passwordConfirmationSchema } from '../lib/password-policy'
import { errorResponse } from './api-errors'
import { AccountRequestError } from './account-request'
import { emailConfig, sendEmail } from './email'
import { emailLayout, escapeHTML, mailDeadline } from './email-template'
import { HumanCheckError } from './human-check'
import { lockAccount, loginDigest, loginSecret } from './login-secrets'
import { AttemptRateLimitError, attemptRateLimitResponse } from './registration-limits'
import { postgresTransaction } from './postgres-transaction'

/**
 * Password reset by email (docs/email-verification.md). The link proves the mailbox, so completing it also verifies
 * the address and enables password sign-in for a Google-only account; it ends every session of the old password,
 * browser and desktop alike, and signs in this browser. This is also how a mailbox owner takes back an address
 * someone else registered and never verified. Only the token's digest is stored, in `users.reset_password_token`,
 * where Payload's resetPassword operation looks it up and sets the new password.
 */
const lifetimeMs = 60 * 60_000
const cooldownMs = 60_000
const dailyLimit = 10
const dayMs = 86_400_000
const pool = (req: PayloadRequest) => (req.payload.db as unknown as PostgresAdapter).pool

export class PasswordResetError extends APIError {
  readonly code = 'PASSWORD_RESET_LINK_EXPIRED'
  constructor() {
    super('重设链接已失效，请重新发送', 410)
  }
}

export const passwordResetRequestSchema = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email({ error: '请输入有效邮箱' }).max(254, '邮箱地址过长')),
})
export const passwordResetSchema = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  password: newPasswordSchema,
  confirmPassword: passwordConfirmationSchema,
}).refine((data) => data.password === data.confirmPassword, { message: '两次输入的密码不一致', path: ['confirmPassword'] })

export function passwordResetEmailTemplate(input: { email: string; token: string; origin: string; supportEmail: string; expiresAt: Date }) {
  const link = new URL('/reset-password', input.origin)
  link.searchParams.set('token', input.token)
  const subject = '重设你的 巧狸 密码'
  const deadline = mailDeadline(input.expiresAt)
  const safety = '链接 1 小时内有效，只能使用一次。请勿转发；重新发送后，旧链接失效。'
  const text = [
    subject,
    `为 ${input.email} 设置新密码：\n${link.toString()}`,
    `${safety}截止 ${deadline}。`,
    `需要帮助？${input.supportEmail}。若非本人操作，请忽略本邮件，密码不会改变。`,
  ].join('\n\n')
  const html = emailLayout({
    origin: input.origin, supportEmail: input.supportEmail, title: '重设密码', preheader: '设置新的 巧狸 密码。链接 1 小时内有效。',
    intro: `为 <strong class="mail-title" style="color:#141413;font-weight:500;word-break:break-all;">${escapeHTML(input.email)}</strong> 设置新密码。`,
    note: `1 小时内有效 · 截止 ${deadline}`,
    button: { label: '设置新密码', url: link.toString() },
    footer: safety,
  })
  return { subject, text, html }
}

/**
 * Sends a reset link when the address has an account and its cooldown (60 s) and daily limit (10) allow it. The
 * response is the same either way, so it reveals neither the account nor the limit.
 */
export async function requestPasswordReset(req: PayloadRequest, raw: unknown): Promise<{ retryAfterSeconds: number }> {
  const { email } = passwordResetRequestSchema.parse(raw)
  const config = emailConfig()
  const token = loginSecret()
  const reserved = await postgresTransaction(pool(req), async (client) => {
    const user = (await client.query<{ id: number }>('SELECT id FROM users WHERE email = $1', [email])).rows[0]
    if (!user) return null
    await lockAccount(client, user.id)
    const now = Date.now()
    const previous = (await client.query<{ send_attempts: string[] }>(
      'SELECT send_attempts FROM solinker_password_resets WHERE user_id = $1 FOR UPDATE', [user.id])).rows[0]
    const attempts = (previous?.send_attempts ?? []).map(Number).filter((at) => at > now - dayMs)
    if ((attempts.at(-1) ?? -Infinity) + cooldownMs > now || attempts.length >= dailyLimit) return null
    await client.query(`INSERT INTO solinker_password_resets (user_id, send_attempts) VALUES ($1, $2::bigint[])
      ON CONFLICT (user_id) DO UPDATE SET send_attempts = EXCLUDED.send_attempts`, [user.id, [...attempts, now]])
    const expiresAt = new Date(now + lifetimeMs)
    await client.query('UPDATE users SET reset_password_token = $2, reset_password_expiration = $3 WHERE id = $1',
      [user.id, loginDigest(token), expiresAt])
    return { userId: user.id, attempt: now, expiresAt }
  })
  if (reserved) {
    try {
      await sendEmail({
        to: [email], category: 'password_reset', idempotencyKey: `solipaw-password-reset/${reserved.userId}/${reserved.attempt}`,
        ...passwordResetEmailTemplate({ email, token, origin: config.origin, supportEmail: config.replyTo, expiresAt: reserved.expiresAt }),
      })
    } catch (error) {
      // The link was never delivered; the user can ask again after the cooldown. Never log the link.
      req.payload.logger.error({ event: 'password_reset_email_failed', status: error instanceof APIError ? error.status : 500 })
    }
  }
  return { retryAfterSeconds: cooldownMs / 1000 }
}

/** Sets the new password and returns the session token for this browser. */
export async function completePasswordReset(req: PayloadRequest, raw: unknown): Promise<{ token: string }> {
  const input = passwordResetSchema.parse(raw)
  const tokenDigest = loginDigest(input.token)
  const found = (await pool(req).query<{ id: number }>(
    'SELECT id FROM users WHERE reset_password_token = $1 AND reset_password_expiration > now()', [tokenDigest])).rows[0]
  if (!found) throw new PasswordResetError()
  const transactionID = await req.payload.db.beginTransaction()
  const transaction = transactionID && (req.payload.db as unknown as PostgresAdapter).sessions?.[String(transactionID)]
  if (!transactionID || !transaction) throw new APIError('账号服务暂时不可用，请稍后重试', 503)
  req.transactionID = transactionID
  try {
    await transaction.db.execute(sql`SET LOCAL lock_timeout = '3s'`)
    await transaction.db.execute(sql`SET LOCAL statement_timeout = '5s'`)
    await transaction.db.execute(sql`SELECT pg_advisory_xact_lock(1397707587, ${found.id}::integer)`)
    const proven = await transaction.db.execute<{ id: number }>(sql`
      UPDATE users SET email_verified = true, has_local_password = true, login_attempts = 0, lock_until = NULL
      WHERE id = ${found.id} AND reset_password_token = ${tokenDigest} AND reset_password_expiration > now() RETURNING id`)
    if (!proven.rows[0]) throw new PasswordResetError()
    await transaction.db.execute(sql`DELETE FROM users_sessions WHERE _parent_id = ${found.id}`)
    await transaction.db.execute(sql`DELETE FROM solinker_device_sessions WHERE owner_id = ${found.id}`)
    // Payload hashes the password, expires the token and adds this browser's session.
    const result = await req.payload.resetPassword({
      collection: 'users', data: { token: tokenDigest, password: input.password }, req, overrideAccess: true,
    })
    if (!result.token) throw new APIError('账号服务暂时不可用，请稍后重试', 503)
    await req.payload.db.commitTransaction(transactionID)
    return { token: result.token }
  } catch (error) {
    await req.payload.db.rollbackTransaction(transactionID)
    throw error
  } finally {
    delete req.transactionID
  }
}

export function passwordResetErrorResponse(error: unknown): Response {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (error instanceof PasswordResetError) return errorResponse(error.message, 410, { headers, code: error.code })
  if (error instanceof HumanCheckError) return errorResponse(error.message, error.status, { headers, code: error.code })
  if (error instanceof AttemptRateLimitError) return attemptRateLimitResponse(error)
  if (error instanceof AccountRequestError) return errorResponse(error.message, error.status, { headers })
  if (error instanceof ZodError) {
    const issue = error.issues.find((item) => item.path[0] !== 'token')
    return error.issues.some((item) => item.path[0] === 'token')
      ? errorResponse('重设链接已失效，请重新发送', 410, { headers, code: 'PASSWORD_RESET_LINK_EXPIRED' })
      : errorResponse(issue?.message ?? '请检查填写格式', 400, { headers })
  }
  if (error instanceof APIError && error.status < 500) return errorResponse(error.message, error.status, { headers })
  return errorResponse('账号服务暂时不可用，请稍后重试', 503, { headers })
}
