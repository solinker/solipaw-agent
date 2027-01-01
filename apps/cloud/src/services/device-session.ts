import { createHash } from 'node:crypto'
import { APIError, type PayloadRequest } from 'payload'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { DeviceIdentity } from '@solipaw/contracts'
import { recordUserDevice } from './user-devices'
import { credentialsDigest, lockAccount, signSessionToken } from './login-secrets'

/** Validated by the `session.*` RPC contract (packages/api) before it reaches this service. */
export type DeviceSessionInput =
  | { operation: 'enroll'; token: string; device: DeviceIdentity }
  | { operation: 'refresh'; token: string; nextToken: string; device: DeviceIdentity }
  | { operation: 'revoke'; token: string }
type Input = DeviceSessionInput
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const unauthorized = () => new APIError('登录已过期，请重新登录。', 401)

function seconds(name: string, fallback: number, max: number) {
  const value = Number(process.env[name] ?? fallback)
  if (!Number.isInteger(value) || value < 60 || value > max) throw new Error(`Invalid ${name}`)
  return value
}
export const accessTokenSeconds = () => seconds('AUTH_ACCESS_TOKEN_SECONDS', 3600, 86400)
export function deviceSessionPolicy() {
  const idle = seconds('AUTH_DEVICE_IDLE_SECONDS', 30 * 86400, 90 * 86400)
  const absolute = seconds('AUTH_DEVICE_MAX_SECONDS', 90 * 86400, 365 * 86400)
  if (idle > absolute) throw new Error('Device idle lifetime exceeds maximum lifetime')
  return { idle, absolute }
}

interface Row {
  id: string
  owner_id: number
  session_id: string
  token_hash: string
  previous_hash: string | null
  credentials_hash: string
  expires_at: Date
  absolute_expires_at: Date
}

/** Only this service can access the private table. No Payload CRUD or plaintext secrets. */
export async function manageDeviceSession(req: PayloadRequest, input: Input) {
  const pool = (req.payload.db as unknown as PostgresAdapter).pool
  const client = await pool.connect()
  let invalid = false
  let committed = false
  try {
    await client.query('BEGIN')
    await client.query("SET LOCAL lock_timeout = '3s'")
    await client.query("SET LOCAL statement_timeout = '5s'")
    const id = input.token.split('.')[0]!
    const digest = hash(input.token)
    // Serialize all operations for a device, including an enrollment response lost in transit.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [id])
    let row = (
      await client.query<Row>('SELECT * FROM solinker_device_sessions WHERE id = $1', [id])
    ).rows[0]
    const owner = input.operation === 'enroll' ? req.user?.id : row?.owner_id
    if (!owner || (input.operation === 'enroll' && req.user?.collection !== 'users'))
      throw unauthorized()
    // Share the account-mutation lock with password changes.
    await lockAccount(client, owner)
    const user = (
      await client.query<{
        id: number
        email: string
        hash: string
        salt: string
        email_verified: boolean
      }>('SELECT id, email, hash, salt, email_verified FROM users WHERE id = $1 FOR UPDATE', [owner])
    ).rows[0]
    if (!user || user.email_verified !== true) throw unauthorized()
    // Lock account before device rows, matching cleanup of other devices on this account.
    // A cleanup may have removed this row while we waited for the account lock.
    row = (
      await client.query<Row>('SELECT * FROM solinker_device_sessions WHERE id = $1 FOR UPDATE', [
        id,
      ])
    ).rows[0]
    const sid =
      input.operation === 'enroll'
        ? req.user && '_sid' in req.user
          ? (req.user._sid as string)
          : undefined
        : row?.session_id
    const session = (
      await client.query<{ expires_at: Date }>(
        'SELECT expires_at FROM users_sessions WHERE id = $1 AND _parent_id = $2 FOR UPDATE',
        [sid, owner]
      )
    ).rows[0]
    const now = Date.now()
    const policy = deviceSessionPolicy()
    const credentialsHash = credentialsDigest(user)
    if (input.operation === 'enroll') {
      if (!sid || !session || session.expires_at.getTime() <= now) throw unauthorized()
      if (row && (row.owner_id !== owner || row.session_id !== sid || row.token_hash !== digest))
        throw unauthorized()
      if (!row) {
        const existing = await client.query(
          'SELECT id FROM solinker_device_sessions WHERE session_id = $1',
          [sid]
        )
        if (existing.rowCount) throw unauthorized()
        await client.query(
          `DELETE FROM solinker_device_sessions d WHERE owner_id = $1 AND
          (expires_at <= now() OR NOT EXISTS (SELECT 1 FROM users_sessions s WHERE s.id = d.session_id AND s._parent_id = d.owner_id))`,
          [owner]
        )
        row = (
          await client.query<Row>(
            `INSERT INTO solinker_device_sessions (id, owner_id, session_id, token_hash, credentials_hash, expires_at, absolute_expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
            [
              id,
              owner,
              sid,
              digest,
              credentialsHash,
              new Date(now + policy.idle * 1000),
              new Date(now + policy.absolute * 1000),
            ]
          )
        ).rows[0]!
      }
    }
    if (!row) throw unauthorized()
    if (input.operation === 'revoke') {
      if (digest !== row.token_hash && digest !== row.previous_hash) throw unauthorized()
      await client.query('DELETE FROM users_sessions WHERE id = $1 AND _parent_id = $2', [
        row.session_id,
        owner,
      ])
      await client.query('DELETE FROM solinker_device_sessions WHERE id = $1', [id])
      await client.query('COMMIT')
      committed = true
      return { revoked: true as const }
    }
    if (input.operation === 'refresh' && digest !== row.token_hash && digest !== row.previous_hash)
      throw unauthorized()
    if (
      !session ||
      row.credentials_hash !== credentialsHash ||
      row.expires_at.getTime() <= now ||
      row.absolute_expires_at.getTime() <= now
    ) {
      invalid = true
    } else if (input.operation === 'refresh') {
      if (input.nextToken.split('.')[0] !== id || input.nextToken === input.token)
        throw new APIError('续期凭证格式不正确', 400)
      const nextHash = hash(input.nextToken)
      if (row.token_hash === digest) {
        row = (
          await client.query<Row>(
            `UPDATE solinker_device_sessions SET previous_hash = token_hash, token_hash = $2,
           expires_at = LEAST(absolute_expires_at, $3) WHERE id = $1 RETURNING *`,
            [id, nextHash, new Date(now + policy.idle * 1000)]
          )
        ).rows[0]!
      } else if (!(row.previous_hash === digest && row.token_hash === nextHash)) {
        // Known previous token reused with a different successor: revoke the family.
        // Unknown random credentials must not be able to revoke somebody else's device.
        if (row.previous_hash !== digest) throw unauthorized()
        invalid = true
      }
      // An identical retry returns the same transition without extending the idle deadline.
    }
    if (invalid) {
      await client.query('DELETE FROM users_sessions WHERE id = $1 AND _parent_id = $2', [
        row.session_id,
        owner,
      ])
      await client.query('DELETE FROM solinker_device_sessions WHERE id = $1', [id])
      await client.query('COMMIT')
      committed = true
      throw unauthorized()
    }
    await client.query(
      'UPDATE users_sessions SET expires_at = $1 WHERE id = $2 AND _parent_id = $3',
      [row.expires_at, row.session_id, owner]
    )
    const { token, exp } = await signSessionToken(req, user, row.session_id, row.expires_at, accessTokenSeconds())
    await recordUserDevice(client, user.id, input.device)
    await client.query('COMMIT')
    committed = true
    // Main installs this cookie only after checking its local session generation.
    return {
      accessToken: token,
      expiresAt: exp * 1000,
      owner: String(owner),
      sessionId: row.session_id,
      refreshExpiresAt: row.expires_at.getTime(),
    }
  } catch (error) {
    if (!committed) await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
