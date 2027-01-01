import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { APIError, type PayloadRequest } from 'payload'
import { desktopChallengeSchema } from '@solipaw/contracts'
import { z } from 'zod'
import { passwordlessProvisionToken } from '../collections/Users'
import { isRegistrationEmailAllowed, unsupportedRegistrationEmail } from '../lib/registration-email-domain'
import { sendEmail } from './email'
import { captchaVerifyParamField, humanCheckConfig, verifyHumanCheck } from './human-check'
import { credentialsDigest, lockAccount, loginChallenge, loginSecret } from './login-secrets'
import { postgresTransaction, type DatabaseClient, type DatabasePool } from './postgres-transaction'
import { duplicateEmail, provisionPersonalAccount } from './register'
import { clientIPKey, registrationIPKey } from './registration-ip'
import { consumePasswordResetAttempt, consumeRegistrationAttempt } from './registration-limits'

export const authPool = (req: PayloadRequest) => (req.payload.db as unknown as { pool: DatabasePool }).pool
export const expired = () => new APIError('登录请求已失效，请重新开始。', 410)
const requestSchema = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  purpose: z.enum(['register', 'login']),
  desktopChallenge: desktopChallengeSchema,
})
const codeSchema = z.string().regex(/^\d{6}$/)
interface Attempt {
  id: string
  purpose: 'login' | 'register' | 'github'
  email: string
  code_digest: string | null
  attempts: number
  github_id: string | null
  email_confirmed: boolean
  verified: boolean
  approved: boolean
}
interface User {
  id: number
  email: string
  email_verified: boolean
  hash: string
  salt: string
}
const emailPolicy = (email: string) => {
  if (!isRegistrationEmailAllowed(email)) throw new APIError(unsupportedRegistrationEmail, 403)
}

export async function createAttempt(
  req: PayloadRequest, desktopChallenge: string, purpose: Attempt['purpose'],
  proof: { email?: string; digest?: string; launch?: string },
  id = randomUUID(),
) {
  const expiresAt = new Date(Date.now() + 10 * 60_000)
  await postgresTransaction(authPool(req), async client => {
    await client.query(`DELETE FROM solinker_desktop_logins WHERE kind IN ('email','github') AND expires_at < now() - interval '1 day'`)
    await client.query(`INSERT INTO solinker_desktop_logins(id, kind, challenge, expires_at) VALUES ($1,$2,$3,$4)`,
      [id, purpose === 'github' ? 'github' : 'email', desktopChallenge, expiresAt])
    await client.query(`INSERT INTO solipaw_desktop_auth(id, purpose, email, code_digest, launch_digest) VALUES ($1,$2,$3,$4,$5)`,
      [id, purpose, proof.email, proof.digest, proof.launch])
  })
  return { id, expiresAt: expiresAt.getTime() }
}

function codeDigest(req: PayloadRequest, id: string, code: string) {
  return createHmac('sha256', req.payload.secret).update('desktop-code:' + id + ':' + code).digest('hex')
}

const randomCode = () => String(randomInt(1_000_000)).padStart(6, '0')
async function deliverCode(req: PayloadRequest, id: string, email: string, code: string) {
  // Use a separate committed mailbox bucket, so cancelling a desktop attempt cannot reset its limit.
  const bucket = createHmac('sha256', req.payload.secret).update('desktop-mail:' + email).digest('hex')
  try {
    await consumeRegistrationAttempt(authPool(req), bucket)
    await sendEmail({
      to: [email], category: 'desktop_login', idempotencyKey: 'solipaw-login/' + id,
      subject: 'Solipaw · 邮箱验证码',
      text: `你的巧狸桌面端验证码是 ${code}。本次操作须在 10 分钟内完成。请勿转发验证码。若非本人操作，请忽略本邮件。\n\nYour Solipaw desktop verification code is ${code}. Complete sign-in within 10 minutes. Do not share this code.`,
    })
  } catch (error) {
    await authPool(req).query('DELETE FROM solinker_desktop_logins WHERE id=$1 AND approved=false', [id])
    throw error
  }
}

export async function requestEmailCode(req: PayloadRequest, request: Request, raw: unknown) {
  const { purpose, email, desktopChallenge } = requestSchema.parse(raw)
  await consumePasswordResetAttempt(authPool(req), clientIPKey(request, 'desktop-email'))
  if (purpose === 'register') emailPolicy(email)
  const id = randomUUID(), code = randomCode()
  const { expiresAt } = await createAttempt(req, desktopChallenge, purpose, { email, digest: codeDigest(req, id, code) }, id)
  await deliverCode(req, id, email, code)
  return { expiresAt }
}

async function attempt(client: DatabaseClient, id: string) {
  const row = (await client.query<Attempt>(`
    SELECT a.*, d.approved FROM solinker_desktop_logins d JOIN solipaw_desktop_auth a USING(id)
    WHERE d.id=$1 AND d.expires_at > clock_timestamp() AND d.session_id IS NULL
    FOR UPDATE OF d, a`, [id])).rows[0]
  if (!row?.email || row.approved || row.attempts >= 5) throw expired()
  return row
}

/** Commit failed attempts before returning an error, even when the user retries concurrently. */
async function confirmCode(req: PayloadRequest, id: string, code: string, github: boolean) {
  const matched = await postgresTransaction(authPool(req), async client => {
    const row = await attempt(client, id)
    if ((row.purpose === 'github') !== github || !row.code_digest || row.verified) throw expired()
    if (!timingSafeEqual(Buffer.from(row.code_digest, 'hex'), Buffer.from(codeDigest(req, id, code), 'hex'))) {
      await client.query('UPDATE solipaw_desktop_auth SET attempts=attempts+1 WHERE id=$1', [id])
      return false
    }
    await client.query('UPDATE solipaw_desktop_auth SET verified=true, email_confirmed=true, code_digest=NULL WHERE id=$1', [id])
    return true
  })
  if (!matched) throw new APIError('验证码错误，请重试。', 400)
}

async function createVerifiedAccount(req: PayloadRequest, email: string) {
  const transaction = await req.payload.db.beginTransaction()
  if (!transaction) throw new APIError('注册服务暂时不可用', 503)
  req.transactionID = transaction
  req.context.provisionAccount = true
  req.context.passwordlessProvision = passwordlessProvisionToken
  try {
    const user = await provisionPersonalAccount(req.payload, req, {
      email, name: email.split('@')[0]!.slice(0, 80), emailVerified: true, password: loginSecret() + loginSecret(),
    })
    await req.payload.db.commitTransaction(transaction)
    return user.id
  } catch (error) {
    await req.payload.db.rollbackTransaction(transaction)
    if (duplicateEmail(error)) throw new APIError('账号已注册，请重新登录。', 409)
    throw error
  } finally {
    delete req.transactionID
    delete req.context.provisionAccount
    delete req.context.passwordlessProvision
  }
}

/** Only a verified attempt can authorize its original device. Existing email accounts
 * need a separate mailbox proof on the first GitHub link. */
export async function authorizeAttempt(req: PayloadRequest, request: Request, id: string, captcha?: string) {
  const result = await postgresTransaction(authPool(req), async client => {
    const row = await attempt(client, id)
    if (!row.verified || (row.purpose === 'github' && !row.github_id)) throw expired()
    if (row.github_id)
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['github:' + row.github_id])
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['desktop-email:' + row.email])
    const linked = row.github_id && (await client.query<{ owner_id: number }>(
      'SELECT owner_id FROM solipaw_github_accounts WHERE github_id=$1', [row.github_id])).rows[0]
    const byEmail = (await client.query<{ id: number }>('SELECT id FROM users WHERE email=$1', [row.email])).rows[0]
    let owner = linked ? linked.owner_id : byEmail?.id
    if (row.purpose === 'register' && owner) throw new APIError('此邮箱已注册，请直接登录。', 409)
    if (!owner) {
      if (row.purpose === 'login') throw new APIError('此邮箱尚未注册，请先创建账号。', 404)
      emailPolicy(row.email)
      if (row.purpose === 'github' && process.env.GITHUB_REGISTRATION_ENABLED !== 'true')
        throw new APIError('GitHub 新账号注册暂未启用', 403)
      const config = humanCheckConfig()
      if (config && !captcha) return { action: 'captcha' as const }
      await verifyHumanCheck(config, captcha, request.signal)
      await consumeRegistrationAttempt(authPool(req), registrationIPKey(request))
      owner = await createVerifiedAccount(req, row.email)
    } else if (row.github_id && !linked && !row.email_confirmed) {
      const code = randomCode()
      await client.query(`UPDATE solipaw_desktop_auth SET verified=false,code_digest=$2 WHERE id=$1`,
        [id, codeDigest(req, id, code)])
      return { action: 'link' as const, email: row.email, code }
    }
    await lockAccount(client, owner)
    const user = (await client.query<User>('SELECT id,email,email_verified,hash,salt FROM users WHERE id=$1 FOR UPDATE', [owner])).rows[0]
    if (!user || (!linked && user.email !== row.email)) throw expired()
    if (!user.email_verified) throw new APIError('请先完成原账号的邮箱验证。', 403)
    if (row.github_id && !linked)
      await client.query('INSERT INTO solipaw_github_accounts (owner_id, github_id) VALUES ($1,$2)', [owner, row.github_id])
    await client.query(`UPDATE solinker_desktop_logins SET owner_id=$2,credentials_hash=$3,approved=true WHERE id=$1`,
      [id, owner, credentialsDigest(user)])
    return { action: 'done' as const }
  })
  if (result.action === 'link') await deliverCode(req, id, result.email, result.code)
  return result.action === 'done' ? null : '/auth/desktop/verify?id=' + id + '&action=' + result.action
}

export async function verifyEmailCode(req: PayloadRequest, request: Request, raw: unknown) {
  const { code, verifier } = z.strictObject({ code: codeSchema, verifier: desktopChallengeSchema }).parse(raw)
  const item = (await authPool(req).query<{ id: string }>(
    "SELECT id FROM solinker_desktop_logins WHERE kind='email' AND challenge=$1", [loginChallenge(verifier)])).rows[0]
  if (!item) throw expired()
  await confirmCode(req, item.id, code, false)
  return { verificationPath: await authorizeAttempt(req, request, item.id) }
}

export async function finishBrowserChallenge(req: PayloadRequest, request: Request, raw: unknown) {
  const { id, code, captchaVerifyParam } = z.strictObject({
    id: z.uuid(), code: codeSchema.optional(), captchaVerifyParam: captchaVerifyParamField,
  }).parse(raw)
  if (code) await confirmCode(req, id, code, true)
  if (await authorizeAttempt(req, request, id, captchaVerifyParam)) throw new APIError('请完成安全验证。', 400)
  return { approved: true }
}
