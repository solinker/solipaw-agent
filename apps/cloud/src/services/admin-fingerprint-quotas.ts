import { APIError } from 'payload'
import { fingerprintQuotaQuerySchema, fingerprintQuotaUpdateSchema, type FingerprintQuotaView } from '@solipaw/contracts'
import { fingerprintRules, fingerprintUsage } from './business/fingerprint-quotas'
import { postgresTransaction, type DatabaseClient, type DatabasePool } from './postgres-transaction'

async function assertOwner(client: DatabaseClient, ownerId: number | null) {
  if (ownerId !== null && !(await client.query('SELECT 1 FROM users WHERE id=$1', [ownerId])).rowCount)
    throw new APIError('没有找到该用户', 404)
}

export async function readFingerprintQuota(pool: DatabasePool, query: unknown): Promise<FingerprintQuotaView> {
  const ownerId = fingerprintQuotaQuerySchema.parse(query).ownerId ?? null
  return postgresTransaction(pool, async client => {
    await assertOwner(client, ownerId)
    const rules = await fingerprintRules(client, ownerId)
    const usage = ownerId === null ? null : await fingerprintUsage(client, ownerId, true, true)
    return { ...rules, used: usage && { total: usage.total, daily: usage.daily } }
  }, true)
}

export async function updateFingerprintQuota(pool: DatabasePool, adminId: number, input: unknown) {
  const { ownerId, revision, platformRevision, limits, reason } = fingerprintQuotaUpdateSchema.parse(input)
  return postgresTransaction(pool, async client => {
    // Serialize only administrative edits. A confirmation covers both the displayed defaults and the account revision.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('solinker_fingerprint_quotas'),0)")
    await assertOwner(client, ownerId)
    const before = await fingerprintRules(client, ownerId)
    if (revision !== before.revision || platformRevision !== before.platformRevision)
      throw new APIError('配额已变更，请关闭后重新打开并核对', 409)
    if (before.limits.total === limits.total && before.limits.daily === limits.daily)
      throw new APIError('配额未修改', 400)
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO solinker_fingerprint_quotas(owner_id,limits,admin_id,reason) VALUES($1,$2,$3,$4) RETURNING id`,
      [ownerId, limits, adminId, reason])
    return { revision: rows[0]!.id }
  })
}
