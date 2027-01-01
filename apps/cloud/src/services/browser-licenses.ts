import { createHmac, randomBytes } from 'node:crypto'
import { APIError } from 'payload'
import type { BrowserKeyRequest, BrowserLeaseRequest } from '@solipaw/api'
import { browserLeaseSigner, leaseSeconds } from './browser-lease-signature'
import { postgresTransaction, type DatabaseClient, type DatabasePool } from './postgres-transaction'
import { clientIPKey } from './registration-ip'

const launchSeconds = 60
type License = { id: string; max_concurrency: number; revoked: boolean; guest_host: string | null }
type Lease = { key_id: string; expires_at: Date }
const token = () => randomBytes(32).toString('base64url')
// Keep the host namespace stable for existing guest licenses and active leases.
const digest = (secret: string, purpose: 'host' | 'launch-v2' | 'lease-v2', value: string) =>
  createHmac('sha256', secret).update('browser-v1/' + purpose + '/' + value).digest('hex')
const invalid = () => new APIError('浏览器授权无效或已过期', 401)
const full = () => new APIError('当前设备的浏览器并发名额已用完', 409)

async function lookupLicense(client: DatabaseClient, guest: string | null, owner: number | null, request: Request) {
  const lookup = () => client.query<License>(
    'SELECT * FROM solipaw_browser_keys WHERE guest_host=$1 OR owner_id=$2 FOR SHARE', [guest, owner])
  const existing = (await lookup()).rows[0]
  if (existing) return existing
  const insert = await client.query<License>(
    'INSERT INTO solipaw_browser_keys(guest_host,owner_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING *', [guest, owner])
  // Concurrent first opens share one license. Only the successful creator of a
  // guest license consumes the IP bucket. Registered users normally have a row.
  if (!insert.rowCount) return (await lookup()).rows[0]
  if (guest) {
    const ip = clientIPKey(request, 'browser-key')
    const allowed = await client.query(`
      INSERT INTO solinker_registration_limits(ip_hash,attempts)
      VALUES ($1,ARRAY[(EXTRACT(EPOCH FROM clock_timestamp())*1000)::bigint])
      ON CONFLICT (ip_hash) DO UPDATE SET
        attempts=CASE WHEN solinker_registration_limits.updated_at < now()-interval '1 minute'
          THEN excluded.attempts ELSE solinker_registration_limits.attempts || excluded.attempts END,
        updated_at=clock_timestamp()
      WHERE cardinality(solinker_registration_limits.attempts)<10
         OR solinker_registration_limits.updated_at < now()-interval '1 minute'`, [ip])
    if (!allowed.rowCount) throw new APIError('新设备申请过于频繁，请稍后再试', 429)
  }
  return insert.rows[0]
}

export async function browserKey(pool: DatabasePool, secret: string, input: BrowserKeyRequest, owner: number | null, request: Request) {
  const { devPublicKey } = browserLeaseSigner(request)
  const host = digest(secret, 'host', input.hostId)
  return postgresTransaction(pool, async client => {
    const license = await lookupLicense(client, owner === null ? host : null, owner, request)
    if (!license || license.revoked) throw invalid()
    const key = token()
    await client.query(`INSERT INTO solipaw_browser_launch_keys(token_hash,key_id,host_hash,payload_sha256,expires_at)
      VALUES ($1,$2,$3,$4,clock_timestamp()+$5*interval '1 second')`,
      [digest(secret, 'launch-v2', key), license.id, host, input.payloadSha256, launchSeconds])
    await client.query(`DELETE FROM solipaw_browser_launch_keys WHERE token_hash IN (
      SELECT token_hash FROM solipaw_browser_launch_keys WHERE expires_at<=now()
      ORDER BY expires_at LIMIT 50 FOR UPDATE SKIP LOCKED)`)
    return devPublicKey ? { key, devPublicKey } : { key }
  })
}

async function rememberNonce(client: DatabaseClient, tokenHash: string, nonce: string) {
  const inserted = await client.query(`INSERT INTO solipaw_browser_lease_nonces(token_hash,nonce)
    VALUES ($1,$2) ON CONFLICT DO NOTHING`, [tokenHash, nonce])
  if (!inserted.rowCount) throw invalid()
}

// All changes to a host's active count (including a renewal near expiry)
// share one transaction lock. Recheck validity after the wait.
async function lockQuota(client: DatabaseClient, keyId: string, host: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['solipaw/leases/' + keyId + '/' + host])
}

export async function browserLease(
  pool: DatabasePool, secret: string, action: 'acquire' | 'renew' | 'release',
  bearer: string, input: BrowserLeaseRequest, request: Request,
) {
  const host = digest(secret, 'host', input.hostId)
  const { instanceId, version, payloadSha256, nonce } = input
  const leaseHash = digest(secret, 'lease-v2', bearer)
  const params = [leaseHash, host, instanceId, version, payloadSha256]
  if (action !== 'acquire') {
    return postgresTransaction(pool, async client => {
      const record = await client.query<{ key_id: string }>(`SELECT key_id FROM solipaw_browser_leases
        WHERE token_hash=$1 AND host_hash=$2 AND instance_id=$3 AND version=$4 AND payload_sha256=$5`, params)
      const id = record.rows[0]?.key_id
      if (!id) throw invalid()
      await lockQuota(client, id, host)
      if (action === 'release') {
        const result = await client.query(`DELETE FROM solipaw_browser_leases l WHERE token_hash=$1 AND host_hash=$2
          AND instance_id=$3 AND version=$4 AND payload_sha256=$5 AND expires_at>clock_timestamp()
          AND NOT EXISTS (SELECT 1 FROM solipaw_browser_lease_nonces n WHERE n.token_hash=l.token_hash AND n.nonce=$6)`,
          [...params, nonce])
        if (!result.rowCount) throw invalid()
        return null
      }
      const signer = browserLeaseSigner(request)
      const license = await client.query('SELECT id FROM solipaw_browser_keys WHERE id=$1 AND NOT revoked FOR SHARE', [id])
      if (!license.rowCount) throw invalid()
      const result = await client.query<Lease>(`UPDATE solipaw_browser_leases
        SET expires_at=clock_timestamp()+$6*interval '1 second'
        WHERE token_hash=$1 AND host_hash=$2 AND instance_id=$3 AND version=$4 AND payload_sha256=$5
          AND expires_at>clock_timestamp()
        RETURNING key_id,expires_at`, [...params, leaseSeconds])
      const lease = result.rows[0]
      if (!lease) throw invalid()
      await rememberNonce(client, leaseHash, nonce)
      return signer.signGrant(action, input, bearer, lease, bearer)
    })
  }

  const signer = browserLeaseSigner(request)
  return postgresTransaction(pool, async client => {
    const proof = [digest(secret, 'launch-v2', bearer), host, payloadSha256]
    const candidate = await client.query<{ key_id: string }>(`SELECT key_id FROM solipaw_browser_launch_keys
      WHERE token_hash=$1 AND host_hash=$2 AND payload_sha256=$3 AND expires_at>clock_timestamp()`, proof)
    const id = candidate.rows[0]?.key_id
    if (!id) throw invalid()
    await lockQuota(client, id, host)
    const key = (await client.query<License>(
      'SELECT * FROM solipaw_browser_keys WHERE id=$1 FOR SHARE', [id])).rows[0]
    if (!key || key.revoked || (key.guest_host && key.guest_host !== host)) throw invalid()
    // Consume only a still-valid key. Waiting on a busy host must not
    // extend the lifetime or let two concurrent calls spend the same key.
    const admission = await client.query(`DELETE FROM solipaw_browser_launch_keys
      WHERE token_hash=$1 AND host_hash=$2 AND payload_sha256=$3 AND key_id=$4
        AND expires_at>clock_timestamp()`, [...proof, id])
    if (!admission.rowCount) throw invalid()
    await client.query('DELETE FROM solipaw_browser_leases WHERE key_id=$1 AND host_hash=$2 AND expires_at<=clock_timestamp()', [id, host])
    const count = await client.query<{ used: number }>(`SELECT count(*)::int AS used FROM solipaw_browser_leases
      WHERE key_id=$1 AND host_hash=$2 AND expires_at>clock_timestamp()`, [id, host])
    if (count.rows[0]!.used >= key.max_concurrency) throw full()
    const leaseToken = token()
    const tokenHash = digest(secret, 'lease-v2', leaseToken)
    const created = await client.query<Lease>(`INSERT INTO solipaw_browser_leases
      (token_hash,key_id,host_hash,instance_id,version,payload_sha256,expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp()+$7*interval '1 second')
      ON CONFLICT (host_hash,instance_id) DO NOTHING RETURNING key_id,expires_at`,
      [tokenHash, id, host, instanceId, version, payloadSha256, leaseSeconds])
    const lease = created.rows[0]
    if (!lease) throw full()
    await rememberNonce(client, tokenHash, nonce)
    // Opportunistic bounded cleanup for devices that never return after a crash.
    await client.query(`DELETE FROM solipaw_browser_leases WHERE token_hash IN (
      SELECT token_hash FROM solipaw_browser_leases WHERE expires_at<=now()
      ORDER BY expires_at LIMIT 50 FOR UPDATE SKIP LOCKED)`)
    return signer.signGrant(action, input, bearer, lease, leaseToken)
  })
}
