import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { getFieldsToSign, jwtSign, type PayloadRequest } from 'payload'
import type { DatabaseClient } from './postgres-transaction'

/** Secrets, digests and PKCE-style challenges shared by every login flow. */
export const loginSecret = () => randomBytes(32).toString('base64url')
export const loginDigest = (value: string) => createHash('sha256').update(value).digest('hex')
export const loginChallenge = (value: string) => createHash('sha256').update(value).digest('base64url')

/** Fingerprint of the current password: trust created before a password change no longer matches it. */
export const credentialsDigest = (user: { hash: string; salt: string }) => loginDigest(`${user.hash}:${user.salt}`)

type Client = Pick<DatabaseClient, 'query'>
/**
 * Serializes everything that writes an account's sessions or password: app login, device enrollment and renewal,
 * desktop login, email activation, password change and reset. Payload rewrites the whole sessions array.
 */
export const lockAccount = (client: Client, userId: number) =>
  client.query('SELECT pg_advisory_xact_lock(1397707587, $1::integer)', [userId])

/** Adds a Payload session row directly (the caller holds `lockAccount`) and returns its ID. */
export async function insertUserSession(client: Client, userId: number, expiresAt: Date): Promise<string> {
  const sid = randomUUID()
  await client.query(
    'INSERT INTO users_sessions (_order,_parent_id,id,created_at,expires_at) VALUES ((SELECT COALESCE(max(_order),0)+1 FROM users_sessions WHERE _parent_id=$1),$1,$2,$3,$4)',
    [userId, sid, new Date(), expiresAt])
  return sid
}

/** A browser session lasts as long as one from the login form (the Users collection's token expiration). */
export const browserSessionSeconds = (req: PayloadRequest) => req.payload.collections.users.config.auth.tokenExpiration

/** Signs a product JWT for this session; it expires with the session and never after `maxSeconds`. */
export async function signSessionToken(
  req: PayloadRequest, user: { id: number; email: string }, sid: string, expiresAt: Date, maxSeconds: number
) {
  const { token, exp } = await jwtSign({
    fieldsToSign: getFieldsToSign({ collectionConfig: req.payload.collections.users.config, email: user.email, sid,
      user: { id: user.id, email: user.email, emailVerified: true, collection: 'users' } as PayloadRequest['user'] }),
    secret: req.payload.secret,
    tokenExpiration: Math.max(1, Math.min(maxSeconds, Math.floor((expiresAt.getTime() - Date.now()) / 1000))),
  })
  return { token, exp }
}
