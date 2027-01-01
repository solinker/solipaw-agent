import {
  fingerprintLimitsSchema, fingerprintOverridesSchema,
  type FingerprintOverrides,
} from '@solipaw/contracts'
import type { Owner, Queryable } from './db'
import { invalid } from './db'

type Revision = {
  id: number; owner_id: number | null; limits: unknown; admin_id: number; reason: string; created_at: Date
}

export async function fingerprintRules(client: Queryable, ownerId: number | null) {
  const { rows } = await client.query<Revision>(
    `(SELECT * FROM solinker_fingerprint_quotas WHERE owner_id IS NULL ORDER BY id DESC LIMIT 1)
     UNION ALL
     (SELECT * FROM solinker_fingerprint_quotas WHERE owner_id=$1 ORDER BY id DESC LIMIT 1)`, [ownerId])
  const defaults = rows.find(row => row.owner_id === null)
  const current = rows.find(row => row.owner_id === ownerId)
  const platform = defaults ? fingerprintLimitsSchema.parse(defaults.limits) : { total: null, daily: null }
  const limits: FingerprintOverrides = ownerId === null ? platform
    : current ? fingerprintOverridesSchema.parse(current.limits) : { total: 'inherit', daily: 'inherit' }
  const effective = {
    total: limits.total === 'inherit' ? platform.total : limits.total,
    daily: limits.daily === 'inherit' ? platform.daily : limits.daily,
  }
  return {
    ownerId, platform, limits, effective, revision: current?.id ?? 0, platformRevision: defaults?.id ?? 0,
    lastChange: current ? { adminId: current.admin_id, at: current.created_at.toISOString(), reason: current.reason } : null,
  }
}

/** Each subquery runs only for a configured limit. The daily index also covers rows deleted today. */
export async function fingerprintUsage(client: Queryable, ownerId: number, total: boolean, daily: boolean) {
  const { rows } = await client.query<{ total: number; daily: number; at: Date }>(
    `SELECT statement_timestamp() AS at,
       CASE WHEN $2 THEN (SELECT count(*)::int FROM solinker_fingerprints
         WHERE owner_id=$1 AND deleted_at IS NULL) ELSE 0 END AS total,
       CASE WHEN $3 THEN (SELECT count(*)::int FROM solinker_fingerprints
         WHERE owner_id=$1 AND created_at >= date_trunc('day', statement_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
         ELSE 0 END AS daily`, [ownerId, total, daily])
  return rows[0]!
}

async function capacity(client: Queryable, ownerId: number) {
  const { effective: { total, daily } } = await fingerprintRules(client, ownerId)
  if (total === null && daily === null) return { remaining: null, limiting: null, at: null }
  if (total === 0 || daily === 0) return { remaining: 0, limiting: 'paused', at: null } as const
  const used = await fingerprintUsage(client, ownerId, total !== null, daily !== null)
  const available = total === null ? Infinity : total - used.total
  const today = daily === null ? Infinity : daily - used.daily
  return { remaining: Math.max(0, Math.min(available, today)), limiting: available <= today ? 'total' : 'daily', at: used.at } as const
}

export async function fingerprintCapacity({ pool, ownerId }: Owner) {
  const result = await capacity(pool, ownerId)
  return result.limiting === null ? { remaining: null, limiting: null }
    : { remaining: result.remaining, limiting: result.limiting }
}

/** Called under the owner save lock. Use the same instant for the UTC boundary and the insert. */
export async function checkFingerprintCreation(client: Queryable, ownerId: number) {
  const { remaining, limiting, at } = await capacity(client, ownerId)
  if (remaining !== 0) return at
  if (limiting === 'paused') throw invalid('当前账号已暂停新建配置', {})
  if (limiting === 'total') throw invalid('配置数量已达上限，请先删除不用的配置。', {})
  throw invalid('今天新建的配置已达上限，请在 UTC 次日零点后重试。', {})
}
