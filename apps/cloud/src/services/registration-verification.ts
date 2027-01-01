import { randomUUID } from 'node:crypto'
import { APIError, type PayloadRequest } from 'payload'
import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import { z } from 'zod'
import { postgresTransaction } from './postgres-transaction'
import { sendRegistrationVerificationEmail } from './registration-verification-email'
import { EmailVerificationError } from './email-verification-errors'
import { isProductUser } from '../access/identity'
import { desktopRegistrationBinding } from './desktop-login'
import {
  browserSessionSeconds, credentialsDigest, insertUserSession, lockAccount, loginDigest as digest, loginSecret as secret,
  signSessionToken,
} from './login-secrets'

/**
 * Email verification after registration (docs/email-verification.md). The emailed link proves the mailbox and only
 * that: opening it anywhere marks the address verified. A session goes only to whoever proved they registered:
 * the browser holding the pending cookie set at registration, or the desktop that registered with a challenge
 * (it redeems its own verifier). Every other browser is told to sign in.
 */
const VERIFICATION_COOKIE = 'solipaw-registration'
const lifetimeMs = 24 * 60 * 60_000
const pool = (req: PayloadRequest) => (req.payload.db as unknown as PostgresAdapter).pool
const sessionExpired = () => new EmailVerificationError('验证会话已过期，请重新登录后发送验证邮件', 401, 'VERIFICATION_SESSION_EXPIRED')
const linkExpired = () => new EmailVerificationError('验证链接已失效，请重新发送验证邮件', 410, 'VERIFICATION_LINK_EXPIRED')
const activationInput = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })

interface VerificationRow {
  user_id: number
  email: string
  email_verified: boolean
  has_local_password: boolean
  hash: string
  salt: string
  token_hash: string
  token_expires_at: Date
  pending_hash: string
  pending_expires_at: Date
  credentials_hash: string
  attempt_id: string
  email_sent: boolean
  send_attempts: string[]
}
const selection = 'SELECT v.*, u.email, u.email_verified, u.has_local_password, u.hash, u.salt FROM solinker_registration_verifications v JOIN users u ON u.id = v.user_id'

function pendingVerificationCookie(value: string, maxAge = 86400): string {
  return `${VERIFICATION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
}
/** Sent with the session the registering browser receives: the pending cookie has done its job. */
export const clearedPendingVerificationCookie = () => pendingVerificationCookie('', 0)
export function readPendingVerificationCookie(request: Request): string | undefined {
  const value = request.headers.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${VERIFICATION_COOKIE}=`))?.slice(VERIFICATION_COOKIE.length + 1)
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined
}
function verificationRetrySeconds(attempts: number[], now = Date.now()): number {
  const recent = attempts.filter((at) => at > now - lifetimeMs).sort((a, b) => a - b)
  const cooldown = (recent.at(-1) ?? -Infinity) + 60_000 - now
  const daily = recent.length >= 10 ? recent[recent.length - 10]! + lifetimeMs - now : 0
  return Math.max(0, Math.ceil(Math.max(cooldown, daily) / 1000))
}
function status(row: VerificationRow, authenticated = false) {
  return { email: row.email, status: row.email_verified ? 'verified' as const : 'pending' as const,
    authenticated, emailSent: row.email_sent, retryAfterSeconds: verificationRetrySeconds(row.send_attempts.map(Number)) }
}

/** This reservation is committed atomically with the new account, never with the email provider. */
export async function prepareRegistrationVerification(req: PayloadRequest, userID: number, email: string, desktopChallenge?: string) {
  const transaction = (req.payload.db as unknown as PostgresAdapter).sessions[String(req.transactionID)]
  if (!transaction) throw new APIError('邮箱验证服务暂时不可用', 503)
  const token = secret(), pending = secret(), attemptId = randomUUID()
  const now = new Date(), expiresAt = new Date(now.getTime() + lifetimeMs)
  const user = (await transaction.db.execute<{ hash: string; salt: string }>(sql`SELECT hash, salt FROM users WHERE id = ${userID}`)).rows[0]
  if (!user) throw new APIError('邮箱验证服务暂时不可用', 503)
  await transaction.db.execute(sql`
    INSERT INTO solinker_registration_verifications
      (user_id,token_hash,token_expires_at,pending_hash,pending_expires_at,credentials_hash,attempt_id,last_attempt_at,send_attempts)
    VALUES (${userID},${digest(token)},${expiresAt.toISOString()},${digest(pending)},${expiresAt.toISOString()},
      ${credentialsDigest(user)},${attemptId},${now.toISOString()},ARRAY[${now.getTime()}]::bigint[])
  `)
  // A desktop that starts the registration owns the session issued once the mailbox is verified.
  if (desktopChallenge) await transaction.db.execute(sql`
    INSERT INTO solinker_desktop_logins (id,kind,owner_id,challenge,credentials_hash,expires_at)
    VALUES (${randomUUID()},'registration',${userID},${desktopChallenge},${credentialsDigest(user)},${expiresAt.toISOString()})
    ON CONFLICT (challenge) DO NOTHING
  `)
  return { userID, email, token, attemptId, expiresAt, pendingCookie: pendingVerificationCookie(pending) }
}

export async function deliverRegistrationVerification(req: PayloadRequest, input: { userID: number; email: string; token: string; attemptId: string; expiresAt: Date }) {
  let emailSent = false
  try { await sendRegistrationVerificationEmail(input); emailSent = true } catch (error) {
    // Keep the committed account recoverable; do not log transport errors or secret links.
    req.payload.logger.error({ event: 'registration_verification_email_failed',
      status: error instanceof APIError ? error.status : 500 })
  }
  // A transient receipt write failure must still return the pending cookie for the committed account.
  try { await pool(req).query('UPDATE solinker_registration_verifications SET email_sent = $3 WHERE user_id = $1 AND attempt_id = $2', [input.userID, input.attemptId, emailSent]) } catch { /* Status can recover on the next resend. */ }
  return emailSent
}

/** Only called after native Payload has proved the password; it never creates a full session. */
export async function createPendingVerificationSession(req: PayloadRequest, userID: number) {
  const pending = secret()
  return postgresTransaction(pool(req), async (client) => {
    await lockAccount(client, userID)
    const row = (await client.query<VerificationRow>(`${selection} WHERE v.user_id = $1 FOR UPDATE OF v`, [userID])).rows[0]
    if (!row || row.email_verified) throw sessionExpired()
    await client.query(`UPDATE solinker_registration_verifications SET pending_hash=$2,pending_expires_at=$3,credentials_hash=$4 WHERE user_id=$1`,
      [userID, digest(pending), new Date(Date.now() + lifetimeMs), credentialsDigest(row)])
    return { cookie: pendingVerificationCookie(pending), status: status(row) }
  })
}

function validPending(row: VerificationRow, pending?: string): boolean {
  return !!pending && row.pending_hash === digest(pending) && row.pending_expires_at.getTime() > Date.now() && row.credentials_hash === credentialsDigest(row)
}

export async function readRegistrationVerification(req: PayloadRequest, pending?: string) {
  if (isProductUser(req.user))
    return { email: req.user.email, status: 'verified' as const, authenticated: true, emailSent: true, retryAfterSeconds: 0 }
  if (!pending) throw sessionExpired()
  const row = (await pool(req).query<VerificationRow>(`${selection} WHERE v.pending_hash = $1`, [digest(pending)])).rows[0]
  if (!row || !validPending(row, pending)) throw sessionExpired()
  return status(row)
}

export async function resendRegistrationVerification(req: PayloadRequest, pending?: string) {
  if (!pending) throw sessionExpired()
  const found = (await pool(req).query<{ user_id: number }>('SELECT user_id FROM solinker_registration_verifications WHERE pending_hash=$1', [digest(pending)])).rows[0]
  if (!found) throw sessionExpired()
  const token = secret(), attemptId = randomUUID()
  const reserved = await postgresTransaction(pool(req), async (client) => {
    await lockAccount(client, found.user_id)
    const row = (await client.query<VerificationRow>(`${selection} WHERE v.user_id=$1 FOR UPDATE OF v`, [found.user_id])).rows[0]
    if (!row || !validPending(row, pending)) throw sessionExpired()
    if (row.email_verified) return { row, send: false as const }
    const now = Date.now(), attempts = row.send_attempts.map(Number).filter((at) => at > now - lifetimeMs)
    const wait = verificationRetrySeconds(attempts, now)
    if (wait) throw new EmailVerificationError(`请在 ${wait} 秒后重新发送`, 429, 'RATE_LIMITED', wait)
    const expiresAt = new Date(now + lifetimeMs)
    await client.query(`UPDATE solinker_registration_verifications SET token_hash=$2,token_expires_at=$3,attempt_id=$4,email_sent=false,last_attempt_at=$5,send_attempts=$6::bigint[] WHERE user_id=$1`,
      [row.user_id, digest(token), expiresAt, attemptId, new Date(now), [...attempts, now]])
    return { row, send: true as const, expiresAt }
  })
  if (!reserved.send) return status(reserved.row)
  const emailSent = await deliverRegistrationVerification(req, { userID: reserved.row.user_id, email: reserved.row.email, token, attemptId, expiresAt: reserved.expiresAt })
  return { email: reserved.row.email, status: 'pending' as const, authenticated: false, emailSent, retryAfterSeconds: 60 }
}

/**
 * The link may be opened any number of times until it expires (mail scanners open links too). `desktop` tells the
 * page that the registering desktop signs itself in, so it sends the user back to the app instead of to sign in.
 */
export async function activateRegistrationVerification(req: PayloadRequest, raw: unknown, pending?: string) {
  const input = activationInput.parse(raw)
  const found = (await pool(req).query<{ user_id: number }>('SELECT user_id FROM solinker_registration_verifications WHERE token_hash=$1', [digest(input.token)])).rows[0]
  if (!found) throw linkExpired()
  return postgresTransaction(pool(req), async (client) => {
    await lockAccount(client, found.user_id)
    const row = (await client.query<VerificationRow>(`${selection} WHERE v.user_id=$1 FOR UPDATE OF v, u`, [found.user_id])).rows[0]
    if (!row || row.token_hash !== digest(input.token) || row.token_expires_at.getTime() <= Date.now()) throw linkExpired()
    await client.query('UPDATE users SET email_verified=true WHERE id=$1', [row.user_id])
    const desktop = Boolean(await desktopRegistrationBinding(client, row.user_id, credentialsDigest(row)))
    // A Google-only account has no registering browser to sign in; it keeps signing in with Google.
    if (!validPending(row, pending) || !row.has_local_password) return { verified: true as const, authenticated: false as const, desktop }
    const expiresAt = new Date(Date.now() + browserSessionSeconds(req) * 1000)
    const sid = await insertUserSession(client, row.user_id, expiresAt)
    const { token } = await signSessionToken(req, { id: row.user_id, email: row.email }, sid, expiresAt, browserSessionSeconds(req))
    await client.query('UPDATE solinker_registration_verifications SET pending_hash=$2 WHERE user_id=$1', [row.user_id, digest(secret())])
    return { verified: true as const, authenticated: true as const, desktop, token }
  })
}
