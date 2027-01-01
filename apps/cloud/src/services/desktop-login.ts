import { randomUUID } from 'node:crypto'
import { APIError, type PayloadRequest } from 'payload'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { z } from 'zod'
import {
  desktopChallengeSchema,
  desktopHandoffURL,
  desktopLoginCancelSchema,
  desktopLoginClaimSchema,
  desktopLoginCompleteSchema,
} from '@solipaw/contracts'
import { isProductUser } from '../access/identity'
import { accessTokenSeconds, deviceSessionPolicy } from './device-session'
import {
  credentialsDigest, insertUserSession, lockAccount, loginChallenge, loginDigest, loginSecret, signSessionToken,
} from './login-secrets'
import { recordUserDevice } from './user-devices'
import { postgresTransaction, type DatabaseClient } from './postgres-transaction'

/**
 * The only place a desktop session is issued. The desktop keeps a random verifier and sends just its
 * SHA-256 challenge; the session goes to whoever redeems that verifier once the row is authorised,
 * never to the browser that clicked a link.
 *
 * - `registration`: bound when the desktop registers. Ready once the mailbox is verified, wherever
 *   the link was opened.
 * - `google`: bound when the desktop starts Google sign-in. Ready once the OAuth attempt it is tied
 *   to (`source_id`) has finished for an account.
 * - `handoff`: started by a signed-in browser. A one-time code in the `solipaw://` link only lets the
 *   desktop claim it; the browser must then approve the desktop's challenge.
 */
const HANDOFF_MS = 120_000
const RETRY_MS = 60_000
const pool = (req: PayloadRequest) => (req.payload.db as unknown as PostgresAdapter).pool
const expired = () => new APIError('桌面端登录请求已失效，请重新开始', 410)

interface LoginRow {
  id: string
  kind: 'registration' | 'handoff' | 'google' | 'email' | 'github'
  owner_id: number | null
  source_id: string | null
  challenge: string | null
  credentials_hash: string | null
  code_hash: string | null
  code_expires_at: Date | null
  approved: boolean
  session_id: string | null
  device_hash: string | null
  expires_at: Date
  completed_at: Date | null
}
interface AccountRow {
  id: number
  email: string
  hash: string
  salt: string
  email_verified: boolean
}
const accountSelection = 'SELECT id, email, hash, salt, email_verified FROM users WHERE id=$1 FOR UPDATE'

function siteOrigin(request: Request): string {
  return new URL(process.env.NEXT_PUBLIC_SERVER_URL || new URL(request.url).origin).origin
}

/** Whether this registration was started by a desktop that has not signed in yet. */
export async function desktopRegistrationBinding(client: Pick<DatabaseClient, 'query'>, userID: number, credentials: string) {
  const row = (await client.query<{ completed_at: Date | null }>(
    `SELECT completed_at FROM solinker_desktop_logins WHERE owner_id=$1 AND kind='registration' AND expires_at>now() AND credentials_hash=$2
     ORDER BY created_at DESC LIMIT 1`, [userID, credentials])).rows[0]
  return row ? { open: row.completed_at === null } : null
}

/** A Google sign-in started by the desktop: ready once `authorizeGoogleDesktop` runs for its attempt. */
export async function bindGoogleDesktop(client: Pick<DatabaseClient, 'query'>, googleLoginID: string, challenge: string, expiresAt: Date) {
  await client.query(`INSERT INTO solinker_desktop_logins (id,kind,source_id,challenge,expires_at) VALUES ($1,'google',$2,$3,$4)`,
    [randomUUID(), googleLoginID, challenge, expiresAt])
}
/** The Google attempt finished for this account: the desktop that started it may now redeem its verifier. */
export async function authorizeGoogleDesktop(client: Pick<DatabaseClient, 'query'>, googleLoginID: string, userID: number, credentials: string) {
  await client.query(`UPDATE solinker_desktop_logins SET owner_id=$2, credentials_hash=$3, approved=true
    WHERE source_id=$1 AND session_id IS NULL`, [googleLoginID, userID, credentials])
}
/** Whether the desktop that started this Google attempt has already received its session. */
export async function googleDesktopSignedIn(client: Pick<DatabaseClient, 'query'>, googleLoginID: string) {
  const row = (await client.query<{ session_id: string | null }>('SELECT session_id FROM solinker_desktop_logins WHERE source_id=$1', [googleLoginID])).rows[0]
  return Boolean(row?.session_id)
}

/** Signs the short-lived access token that the browser cookie and the desktop both use. */
async function signAccessToken(req: PayloadRequest, user: { id: number; email: string }, sid: string, expiresAt: Date) {
  const { token, exp } = await signSessionToken(req, user, sid, expiresAt, accessTokenSeconds())
  return { accessToken: token, expiresAt: exp * 1000, owner: String(user.id), sessionId: sid }
}

/** The signed-in browser asks for a link that lets the desktop claim a session of its own. */
export async function launchDesktopHandoff(req: PayloadRequest) {
  if (!isProductUser(req.user)) throw new APIError('请先登录', 401)
  const owner = req.user.id
  return postgresTransaction(pool(req), async (client) => {
    await lockAccount(client, owner)
    const user = (await client.query<AccountRow>(accountSelection, [owner])).rows[0]
    if (!user?.email_verified) throw new APIError('请先验证邮箱', 403)
    await client.query(`DELETE FROM solinker_desktop_logins WHERE expires_at < now() - interval '1 day'
      OR (owner_id=$1 AND kind='handoff' AND session_id IS NULL)`, [owner])
    const id = randomUUID(), code = loginSecret(), expiresAt = new Date(Date.now() + HANDOFF_MS)
    await client.query(`INSERT INTO solinker_desktop_logins (id,kind,owner_id,credentials_hash,code_hash,code_expires_at,expires_at)
      VALUES ($1,'handoff',$2,$3,$4,$5,$5)`, [id, owner, credentialsDigest(user), loginDigest(code), expiresAt])
    return { url: desktopHandoffURL({ id, code }), expiresAt: expiresAt.getTime() }
  })
}

/** A protocol link only starts a claim; the browser that created it must approve the desktop's challenge. */
export async function claimDesktopHandoff(req: PayloadRequest, request: Request, raw: unknown) {
  const input = desktopLoginClaimSchema.parse(raw)
  return postgresTransaction(pool(req), async (client) => {
    const row = (await client.query<LoginRow>('SELECT * FROM solinker_desktop_logins WHERE id=$1 FOR UPDATE', [input.id])).rows[0]
    if (!row || row.kind !== 'handoff' || row.session_id || !row.code_hash || !row.code_expires_at ||
      row.code_expires_at.getTime() <= Date.now() || row.code_hash !== loginDigest(input.code) ||
      (row.challenge && row.challenge !== input.challenge)) throw expired()
    await client.query('UPDATE solinker_desktop_logins SET challenge=$2 WHERE id=$1', [row.id, input.challenge])
    const url = new URL('/api/account/desktop-login/approve', siteOrigin(request))
    url.search = new URLSearchParams({ id: row.id, challenge: input.challenge }).toString()
    return { approveURL: url.href, expiresAt: row.code_expires_at.getTime() }
  })
}

/** Opened in the system browser by the desktop; returns the page to show afterwards. */
export async function approveDesktopHandoff(req: PayloadRequest, request: Request) {
  const params = new URL(request.url).searchParams
  const id = z.uuid().parse(params.get('id'))
  const challenge = desktopChallengeSchema.parse(params.get('challenge'))
  if (!isProductUser(req.user)) throw expired()
  const owner = req.user.id
  return postgresTransaction(pool(req), async (client) => {
    const row = (await client.query<LoginRow>('SELECT * FROM solinker_desktop_logins WHERE id=$1 FOR UPDATE', [id])).rows[0]
    if (!row || row.kind !== 'handoff' || row.owner_id !== owner || row.challenge !== challenge || row.session_id ||
      !row.code_expires_at || row.code_expires_at.getTime() <= Date.now()) throw expired()
    await client.query('UPDATE solinker_desktop_logins SET approved=true WHERE id=$1', [id])
    return '/auth/desktop'
  })
}

export async function completeDesktopLogin(req: PayloadRequest, raw: unknown) {
  const input = desktopLoginCompleteSchema.parse(raw)
  return postgresTransaction(pool(req), async (client) => {
    const row = (await client.query<LoginRow>('SELECT * FROM solinker_desktop_logins WHERE challenge=$1 FOR UPDATE', [loginChallenge(input.verifier)])).rows[0]
    if (!row || row.expires_at.getTime() <= Date.now()) throw expired()
    if (row.kind === 'google') {
      const attempt = (await client.query<{ status: string }>('SELECT status FROM solinker_google_logins WHERE id=$1', [row.source_id])).rows[0]
      if (!attempt || attempt.status === 'cancelled') throw expired()
    }
    // A Google attempt that has not finished for an account has nobody to sign in yet.
    if (!row.owner_id) return { status: 'waiting' as const, expiresAt: row.expires_at.getTime() }
    await lockAccount(client, row.owner_id)
    const user = (await client.query<AccountRow>(accountSelection, [row.owner_id])).rows[0]
    // A password change after the request ended the trust that created it.
    if (!user || row.credentials_hash !== credentialsDigest(user)) throw expired()
    const now = Date.now(), deviceHash = loginDigest(input.deviceToken)
    if (row.session_id) {
      // The first response may have been lost: the same device can fetch the same session briefly.
      const session = (await client.query<{ expires_at: Date }>('SELECT expires_at FROM users_sessions WHERE id=$1 AND _parent_id=$2', [row.session_id, user.id])).rows[0]
      const device = await client.query('SELECT id FROM solinker_device_sessions WHERE session_id=$1 AND token_hash=$2', [row.session_id, deviceHash])
      if (!row.completed_at || now - row.completed_at.getTime() > RETRY_MS || row.device_hash !== deviceHash ||
        !session || session.expires_at.getTime() <= now || !device.rowCount) throw expired()
      return { status: 'complete' as const, ...(await signAccessToken(req, user, row.session_id, session.expires_at)) }
    }
    if (row.kind !== 'registration' && !user.email_verified) throw expired()
    if (row.kind === 'handoff' && (!row.code_expires_at || row.code_expires_at.getTime() <= now)) throw expired()
    const ready = row.kind === 'registration' ? user.email_verified : row.approved
    if (!ready) return { status: 'waiting' as const, expiresAt: row.expires_at.getTime() }
    const policy = deviceSessionPolicy()
    const expiresAt = new Date(now + policy.idle * 1000)
    const sid = await insertUserSession(client, user.id, expiresAt)
    await client.query('INSERT INTO solinker_device_sessions (id,owner_id,session_id,token_hash,credentials_hash,expires_at,absolute_expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [input.deviceToken.split('.')[0], user.id, sid, deviceHash, row.credentials_hash, expiresAt, new Date(now + policy.absolute * 1000)])
    await recordUserDevice(client, user.id, input.device)
    await client.query('UPDATE solinker_desktop_logins SET session_id=$2, device_hash=$3, completed_at=now() WHERE id=$1', [row.id, sid, deviceHash])
    return { status: 'complete' as const, ...(await signAccessToken(req, user, sid, expiresAt)) }
  })
}

export async function cancelDesktopLogin(req: PayloadRequest, raw: unknown) {
  const input = desktopLoginCancelSchema.parse(raw)
  return postgresTransaction(pool(req), async (client) => {
    const row = (await client.query<LoginRow>('SELECT * FROM solinker_desktop_logins WHERE challenge=$1 FOR UPDATE', [loginChallenge(input.verifier)])).rows[0]
    if (row) {
      if (row.session_id && row.owner_id) {
        await lockAccount(client, row.owner_id)
        await client.query('DELETE FROM users_sessions WHERE id=$1 AND _parent_id=$2', [row.session_id, row.owner_id])
        await client.query('DELETE FROM solinker_device_sessions WHERE session_id=$1', [row.session_id])
      }
      if (row.source_id) await client.query("UPDATE solinker_google_logins SET status='cancelled', oauth_secret=NULL WHERE id=$1", [row.source_id])
      await client.query('DELETE FROM solinker_desktop_logins WHERE id=$1', [row.id])
    }
    return { status: 'idle' as const }
  })
}
