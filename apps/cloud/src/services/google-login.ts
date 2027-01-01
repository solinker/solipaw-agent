import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { APIError, type PayloadRequest } from 'payload'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { generatePayloadCookie } from 'payload/shared'
import { z } from 'zod'
import { googleAuthStartSchema } from '@solipaw/contracts'
import { postgresTransaction, type DatabaseClient } from './postgres-transaction'
import {
  googleAuthorizationURL,
  googleOAuthConfig,
  exchangeGoogleCode,
  googleEmailAuthoritative,
  googleIdentitySchema,
  type GoogleIdentity,
} from './google-oauth'
import {
  browserSessionSeconds, credentialsDigest, insertUserSession, lockAccount, loginDigest, loginSecret, signSessionToken,
} from './login-secrets'
import { googleProvisionToken } from '../collections/Users'
import { provisionPersonalAccount, duplicateEmail } from './register'
import { sendRegistrationVerificationEmail } from './registration-verification-email'
import { registrationIPKey } from './registration-ip'
import { consumeRegistrationAttempt } from './registration-limits'
import { captchaVerifyParamField, humanCheckConfig, verifyHumanCheck } from './human-check'
import { authorizeGoogleDesktop, bindGoogleDesktop, googleDesktopSignedIn } from './desktop-login'
import { PRODUCT_COOKIE_PREFIX } from './auth-realms'
import { isRegistrationEmailAllowed, unsupportedRegistrationEmail } from '../lib/registration-email-domain'

const pool = (req: PayloadRequest) => (req.payload.db as unknown as PostgresAdapter).pool
const expired = () => new APIError('Google 登录请求已失效，请重新开始', 410)
export const googleFinishSchema = z.strictObject({
  id: z.uuid(),
  captchaVerifyParam: captchaVerifyParamField,
  resendEmail: z.boolean().optional(),
})
interface LoginRow extends Record<string, unknown> {
  id: string
  desktop_initiated: boolean
  launch_hash: string
  browser_hash: string | null
  state_hash: string | null
  oauth_secret: string | null
  identity: GoogleIdentity | null
  owner_id: number | null
  credentials_hash: string | null
  status: string
  expires_at: Date
  browser_session_id: string | null
  browser_completed_at: Date | null
  email_token_hash: string | null
  email_proof_email: string | null
  email_verified_at: Date | null
  email_sent: boolean
  email_last_sent_at: Date | null
}
interface AccountRow extends Record<string, unknown> {
  id: number
  email: string
  name: string
  email_verified: boolean
  google_sub: string | null
  has_local_password: boolean
  hash: string
  salt: string
}
function encrypt(value: unknown, secret: string) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv(
    'aes-256-gcm',
    Buffer.from(loginDigest('google-login:' + secret), 'hex'),
    nonce
  )
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url')
}
function decrypt(value: string, secret: string) {
  const data = Buffer.from(value, 'base64url')
  const cipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(loginDigest('google-login:' + secret), 'hex'),
    data.subarray(0, 12)
  )
  cipher.setAuthTag(data.subarray(12, 28))
  return JSON.parse(
    Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8')
  ) as unknown
}
const cookieName = (id: string) => 'solipaw-google-' + id
function browserSecret(request: Request, id: string) {
  return (
    request.headers
      .get('cookie')
      ?.split(';')
      .map((v) => v.trim())
      .find((v) => v.startsWith(cookieName(id) + '='))
      ?.slice(cookieName(id).length + 1) || ''
  )
}
function browserCookie(id: string, value: string) {
  return (
    cookieName(id) +
    '=' +
    value +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=600' +
    (process.env.NODE_ENV === 'production' ? '; Secure' : '')
  )
}
function assertLive(row?: LoginRow): asserts row is LoginRow {
  if (!row || row.status === 'cancelled' || new Date(row.expires_at).getTime() <= Date.now())
    throw expired()
}
function assertBrowser(row: LoginRow, request: Request) {
  if (!row.browser_hash || row.browser_hash !== loginDigest(browserSecret(request, row.id)))
    throw expired()
}
async function readRow(req: PayloadRequest, id: string) {
  return (
    await pool(req).query<LoginRow>('SELECT * FROM solinker_google_logins WHERE id=$1', [
      z.uuid().parse(id),
    ])
  ).rows[0]
}
async function readAccount(client: Pick<DatabaseClient, 'query'>, identity: GoogleIdentity) {
  return (
    await client.query<AccountRow>(
      'SELECT * FROM users WHERE google_sub=$1 OR email=$2 ORDER BY (google_sub=$1) DESC NULLS LAST LIMIT 1',
      [identity.sub, identity.email]
    )
  ).rows[0]
}
export async function startGoogleLogin(req: PayloadRequest, request: Request, raw: unknown) {
  const config = googleOAuthConfig()
  const input = googleAuthStartSchema.parse(raw)
  const id = randomUUID(),
    launch = loginSecret(),
    ip = registrationIPKey(request)
  const expiresAt = new Date(Date.now() + 600_000)
  await postgresTransaction(pool(req), async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      'google-start:' + ip,
    ])
    await client.query(
      'DELETE FROM solinker_google_logins WHERE id IN (SELECT id FROM solinker_google_logins WHERE expires_at<now() ORDER BY expires_at LIMIT 100)'
    )
    const attempts = (
      await client.query<{ count: string }>(
        "SELECT count(*) FROM solinker_google_logins WHERE ip_hash=$1 AND created_at>now()-interval '15 minutes'",
        [ip]
      )
    ).rows[0]
    if (Number(attempts?.count) >= 30) throw new APIError('登录尝试过于频繁，请稍后重试', 429)
    await client.query(
      'INSERT INTO solinker_google_logins (id,desktop_initiated,ip_hash,launch_hash,expires_at) VALUES ($1,$2,$3,$4,$5)',
      [id, Boolean(input.desktopChallenge), ip, loginDigest(launch), expiresAt]
    )
    // The desktop that started this attempt redeems its own session once Google has finished.
    if (input.desktopChallenge) await bindGoogleDesktop(client, id, input.desktopChallenge, expiresAt)
  })
  return {
    id,
    authorizeURL: config.origin + '/api/account/google/authorize?id=' + id + '&ticket=' + launch,
    expiresAt: expiresAt.getTime(),
  }
}
export async function authorizeGoogleLogin(req: PayloadRequest, id: string, ticket: string) {
  z.string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .parse(ticket)
  const binder = loginSecret(),
    state = id + '.' + loginSecret(),
    nonce = loginSecret(),
    verifier = loginSecret()
  const url = googleAuthorizationURL(state, nonce, verifier)
  const result = await pool(req).query(
    "UPDATE solinker_google_logins SET browser_hash=$3,state_hash=$4,oauth_secret=$5,status='authorizing' WHERE id=$1 AND launch_hash=$2 AND status='pending' AND expires_at>now() RETURNING id",
    [
      z.uuid().parse(id),
      loginDigest(ticket),
      loginDigest(binder),
      loginDigest(state),
      encrypt({ nonce, verifier }, req.payload.secret),
    ]
  )
  if (!result.rowCount) throw expired()
  return { url, cookie: browserCookie(id, binder) }
}
export async function callbackGoogleLogin(req: PayloadRequest, request: Request) {
  const params = new URL(request.url).searchParams
  const state = z
    .string()
    .regex(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/)
    .parse(params.get('state'))
  const id = state.slice(0, 36),
    row = await readRow(req, id)
  assertLive(row)
  assertBrowser(row, request)
  if (row.status !== 'authorizing' || row.state_hash !== loginDigest(state) || !row.oauth_secret)
    throw expired()
  if (params.has('error')) {
    await pool(req).query(
      "UPDATE solinker_google_logins SET status='cancelled',oauth_secret=NULL WHERE id=$1",
      [id]
    )
    throw new APIError('已取消 Google 登录，请重新开始', 400)
  }
  const code = z.string().min(1).max(4096).parse(params.get('code'))
  const data = z
    .object({ nonce: z.string(), verifier: z.string() })
    .parse(decrypt(row.oauth_secret, req.payload.secret))
  let identity: GoogleIdentity
  try {
    identity = await exchangeGoogleCode(code, data.nonce, data.verifier)
  } catch (error) {
    await cancelGoogleLogin(req, id)
    throw error
  }
  const changed = await pool(req).query(
    "UPDATE solinker_google_logins SET identity=$2::jsonb,oauth_secret=NULL,status='verified' WHERE id=$1 AND status='authorizing' AND expires_at>now() RETURNING id",
    [id, JSON.stringify(identity)]
  )
  if (!changed.rowCount) throw expired()
  return id
}
/** A misconfigured check counts as required: the page then shows it as unavailable instead of skipping it. */
function registrationCheckConfigured() {
  try { return humanCheckConfig() !== null } catch { return true }
}
export async function googleBrowserStatus(req: PayloadRequest, request: Request, id: string) {
  googleOAuthConfig()
  const row = await readRow(req, id)
  assertLive(row)
  assertBrowser(row, request)
  if (!row.identity) throw expired()
  const account = await readAccount(pool(req), row.identity)
  return {
    id,
    email: row.email_proof_email || row.identity.email,
    newAccount: !account,
    verificationRequired: Boolean(row.email_token_hash && !row.email_verified_at),
    emailSent: row.email_sent,
    retryAfterSeconds: row.email_last_sent_at
      ? Math.max(0, Math.ceil((row.email_last_sent_at.getTime() + 60_000 - Date.now()) / 1000))
      : 0,
    // A new account passes the registration check (captcha) on this page before it is created.
    registrationRequired: !account && registrationCheckConfigured(),
    loginComplete: Boolean(row.browser_session_id && row.status === 'ready'),
    desktopInitiated: row.desktop_initiated,
    desktopComplete: row.desktop_initiated && (await googleDesktopSignedIn(pool(req), id)),
    expiresAt: row.expires_at.getTime(),
  }
}
/**
 * The attempt failed for good (Google error, exchange failure, a conflicting account): the desktop that started it
 * stops waiting at once instead of until expiry. Callers have already matched this browser's binder cookie.
 */
export async function cancelGoogleLogin(req: PayloadRequest, id: string) {
  await pool(req).query(
    "UPDATE solinker_google_logins SET status='cancelled',oauth_secret=NULL WHERE id=$1 AND status<>'ready'", [id])
}
async function createGoogleAccount(req: PayloadRequest, identity: GoogleIdentity) {
  const transaction = await req.payload.db.beginTransaction()
  if (!transaction) throw new APIError('注册服务暂时不可用', 503)
  req.transactionID = transaction
  req.context.provisionAccount = true
  req.context.provisionGoogleAccount = googleProvisionToken
  let userID: number
  try {
    const user = await provisionPersonalAccount(
      req.payload,
      req,
      {
        name: (identity.name?.trim() || identity.email.split('@')[0]!).slice(0, 80),
        email: identity.email,
        password: loginSecret() + loginSecret(),
        emailVerified: googleEmailAuthoritative(identity),
        googleSub: identity.sub,
        googleEmail: identity.email,
        googleLinkedAt: new Date().toISOString(),
      }
    )
    userID = user.id
    await req.payload.db.commitTransaction(transaction)
  } catch (error) {
    await req.payload.db.rollbackTransaction(transaction)
    if (duplicateEmail(error)) throw new APIError('账号已创建，请重新使用 Google 登录', 409)
    throw error
  } finally {
    delete req.transactionID
    delete req.context.provisionAccount
    delete req.context.provisionGoogleAccount
  }
  return { userID }
}
/** The browser that completed OAuth gets its own session cookie; the desktop is signed in separately. */
async function issueSession(client: DatabaseClient, req: PayloadRequest, row: LoginRow, user: AccountRow) {
  if (!user.email_verified) throw new APIError('请先验证邮箱', 403)
  const credentialsHash = credentialsDigest(user)
  const now = Date.now()
  let sid = row.browser_session_id
  let expiresAt: Date
  if (sid) {
    if (
      !row.browser_completed_at ||
      now - row.browser_completed_at.getTime() > 60_000 ||
      row.credentials_hash !== credentialsHash
    )
      throw expired()
    const session = (
      await client.query<{ expires_at: Date }>(
        'SELECT expires_at FROM users_sessions WHERE id=$1 AND _parent_id=$2',
        [sid, user.id]
      )
    ).rows[0]
    if (!session || session.expires_at.getTime() <= now) throw expired()
    expiresAt = session.expires_at
  } else {
    expiresAt = new Date(now + browserSessionSeconds(req) * 1000)
    sid = await insertUserSession(client, user.id, expiresAt)
    await client.query(
      'UPDATE solinker_google_logins SET browser_session_id=$2,credentials_hash=$3,browser_completed_at=now() WHERE id=$1',
      [row.id, sid, credentialsHash]
    )
  }
  const { token } = await signSessionToken(req, user, sid, expiresAt, browserSessionSeconds(req))
  return { accessToken: token }
}
export class GoogleRegistrationRequiredError extends APIError {
  constructor() {
    super('请完成人机验证后继续 Google 登录', 409)
  }
}
export class GoogleRegistrationEmailDomainError extends APIError {
  constructor() {
    super(unsupportedRegistrationEmail, 403)
  }
}
export class GoogleEmailResendCooldownError extends APIError {
  constructor(readonly retryAfterSeconds: number) {
    super('请稍后重新发送验证邮件', 429)
  }
}

/** Email challenges belong to this exact OAuth attempt, including already-verified local users. */
async function prepareEmailProof(
  client: DatabaseClient,
  row: LoginRow,
  user: AccountRow,
  resend = false
) {
  if (row.email_last_sent_at) {
    if (!resend) return undefined
    const wait = Math.ceil((row.email_last_sent_at.getTime() + 60_000 - Date.now()) / 1000)
    if (wait > 0) throw new GoogleEmailResendCooldownError(wait)
  }
  const token = loginSecret()
  await client.query(
    'UPDATE solinker_google_logins SET email_token_hash=$2,email_proof_email=$3,email_verified_at=NULL,email_sent=false,email_last_sent_at=now() WHERE id=$1',
    [row.id, loginDigest(token), user.email]
  )
  return {
    email: user.email,
    token,
    attemptId: randomUUID(),
    expiresAt: row.expires_at,
    googleLoginId: row.id,
  }
}

export async function finishGoogleLogin(req: PayloadRequest, request: Request, raw: unknown) {
  googleOAuthConfig()
  const input = googleFinishSchema.parse(raw),
    row = await readRow(req, input.id)
  assertLive(row)
  assertBrowser(row, request)
  if (!row.identity || !['verified', 'ready'].includes(row.status)) throw expired()
  const identity = googleIdentitySchema.parse(row.identity)
  const account = await readAccount(pool(req), identity)
  if (!account) {
    if (process.env.GOOGLE_REGISTRATION_ENABLED !== 'true')
      throw new APIError('Google 新账号注册暂未启用', 403)
    if (!isRegistrationEmailAllowed(identity.email)) throw new GoogleRegistrationEmailDomainError()
    const humanCheck = humanCheckConfig()
    // Without a captcha the browser is sent to the result page, which runs the check; that costs no attempt.
    if (humanCheck && !input.captchaVerifyParam) throw new GoogleRegistrationRequiredError()
    await consumeRegistrationAttempt(pool(req), registrationIPKey(request))
    await verifyHumanCheck(humanCheck, input.captchaVerifyParam, request.signal)
  }
  const result = await postgresTransaction(pool(req), async (client) => {
    const locked = (
      await client.query<LoginRow>('SELECT * FROM solinker_google_logins WHERE id=$1 FOR UPDATE', [
        row.id,
      ])
    ).rows[0]
    assertLive(locked)
    assertBrowser(locked, request)
    if (!['verified', 'ready'].includes(locked.status)) throw expired()
    // Serialize identity claims as well as per-account sessions, including simultaneous first logins.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      'google-identity:' + identity.sub,
    ])
    let user = await readAccount(client, identity)
    if (!user) {
      if (account) throw expired()
      const created = await createGoogleAccount(req, identity)
      user = (await client.query<AccountRow>('SELECT * FROM users WHERE id=$1', [created.userID]))
        .rows[0]!
    }
    if (locked.owner_id && locked.owner_id !== user.id) throw expired()
    await lockAccount(client, user.id)
    user = (await client.query<AccountRow>('SELECT * FROM users WHERE id=$1 FOR UPDATE', [user.id]))
      .rows[0]!
    if (user.google_sub && user.google_sub !== identity.sub)
      throw new APIError('此邮箱已关联其他 Google 账号', 409)
    const authoritative = googleEmailAuthoritative(identity) && identity.email === user.email
    const proof = locked.email_verified_at && locked.email_proof_email === user.email
    if (
      ((!user.google_sub && !authoritative) || (!user.email_verified && !authoritative)) &&
      !proof
    ) {
      const email = await prepareEmailProof(client, locked, user, input.resendEmail)
      return { verificationRequired: true as const, next: '/auth/google?id=' + row.id, email }
    }
    // An unverified local password must not become usable merely because its mailbox owner signed in.
    if (!user.email_verified && user.has_local_password) {
      await client.query(
        'UPDATE users SET has_local_password=false,reset_password_token=NULL,reset_password_expiration=NULL WHERE id=$1',
        [user.id]
      )
      await client.query('DELETE FROM users_sessions WHERE _parent_id=$1', [user.id])
      await client.query('DELETE FROM solinker_device_sessions WHERE owner_id=$1', [user.id])
    }
    await client.query(
      'UPDATE users SET google_sub=$2,google_email=$3,google_linked_at=COALESCE(google_linked_at,now()),email_verified=true WHERE id=$1',
      [user.id, identity.sub, identity.email]
    )
    user.email_verified = true
    await client.query(
      "UPDATE solinker_google_logins SET owner_id=$2,status='ready' WHERE id=$1",
      [row.id, user.id]
    )
    await authorizeGoogleDesktop(client, row.id, user.id, credentialsDigest(user))
    const session = await issueSession(client, req, locked, user)
    return { verificationRequired: false as const, next: '/auth/google?id=' + row.id, ...session }
  })
  if (result.verificationRequired && result.email) {
    try {
      await sendRegistrationVerificationEmail(result.email)
      await pool(req).query(
        'UPDATE solinker_google_logins SET email_sent=true WHERE id=$1 AND email_token_hash=$2',
        [row.id, loginDigest(result.email.token)]
      )
    } catch {
      // A failed delivery remains recoverable and never turns polling into repeated sends.
      req.payload.logger.error({ event: 'google_login_email_failed' })
    }
  }
  return result
}

export async function verifyGoogleEmail(req: PayloadRequest, raw: unknown) {
  const input = z
    .strictObject({ id: z.uuid(), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
    .parse(raw)
  return postgresTransaction(pool(req), async (client) => {
    const row = (
      await client.query<LoginRow>('SELECT * FROM solinker_google_logins WHERE id=$1 FOR UPDATE', [
        input.id,
      ])
    ).rows[0]
    assertLive(row)
    if (
      !row.identity ||
      row.email_token_hash !== loginDigest(input.token) ||
      !row.email_proof_email
    )
      throw expired()
    await client.query(
      'UPDATE solinker_google_logins SET email_verified_at=COALESCE(email_verified_at,now()) WHERE id=$1',
      [row.id]
    )
    return { verified: true }
  })
}

export function googleSessionCookie(req: PayloadRequest, token: string) {
  return generatePayloadCookie({
    collectionAuthConfig: req.payload.collections.users.config.auth,
    cookiePrefix: PRODUCT_COOKIE_PREFIX,
    token,
  })
}
