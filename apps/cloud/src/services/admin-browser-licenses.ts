import { APIError } from 'payload'
import { browserLicenseChange, browserLicenseQuery, browserLicenseView } from '@solipaw/contracts'
import { postgresTransaction, type DatabasePool } from './postgres-transaction'

export async function readBrowserLicense(pool: DatabasePool, input: unknown) {
  const { ownerId } = browserLicenseQuery.parse(input)
  const result = await pool.query(`SELECT u.id AS "ownerId", COALESCE(k.revision,0) AS revision,
    COALESCE(k.max_concurrency,1) AS "maxConcurrency", COALESCE(k.revoked,false) AS revoked,
    count(l.instance_id)::int AS active, count(DISTINCT l.host_hash)::int AS devices
    FROM users u LEFT JOIN solipaw_browser_keys k ON k.owner_id=u.id
    LEFT JOIN solipaw_browser_leases l ON l.key_id=k.id AND l.expires_at>now()
    WHERE u.id=$1 GROUP BY u.id,k.id`, [ownerId])
  if (!result.rowCount) throw new APIError('未找到账号', 404)
  return browserLicenseView.parse(result.rows[0])
}

export async function updateBrowserLicense(pool: DatabasePool, adminId: number, raw: unknown) {
  const { ownerId, revision, maxConcurrency, revoked, reason } = browserLicenseChange.parse(raw)
  return postgresTransaction(pool, async client => {
    const params = [ownerId, maxConcurrency, revoked]
    if (!revision && !(await client.query('SELECT id FROM users WHERE id=$1 FOR KEY SHARE', [ownerId])).rowCount)
      throw new APIError('未找到账号', 404)
    const result = revision === 0
      ? await client.query<{ id: string }>(`INSERT INTO solipaw_browser_keys(owner_id,max_concurrency,revoked)
          VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`, params)
      : await client.query<{ id: string }>(`UPDATE solipaw_browser_keys SET max_concurrency=$2,revoked=$3,revision=revision+1
          WHERE owner_id=$1 AND revision=$4 RETURNING id`, [...params, revision])
    const id = result.rows[0]?.id
    if (!id) throw new APIError('浏览器授权已变更，请刷新后重新核对', 409)
    await client.query(`INSERT INTO solipaw_browser_license_log(key_id,admin_id,max_concurrency,revoked,reason)
      VALUES($1,$2,$3,$4,$5)`, [id, adminId, maxConcurrency, revoked, reason])
    return { revision: revision + 1 }
  })
}
