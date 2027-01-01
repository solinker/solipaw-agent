import { FINGERPRINT_LEASE_TTL_MS, type FingerprintLease, type ServerInputs } from '@solipaw/api'
import { DEVICE_CHANNEL } from '../device-events/hub'
import { conflict, notFound, transaction, type Owner, type Queryable } from './db'

/**
 * 配置的占用（`fingerprintLeasesContract`）：一个配置同一时间只在一台电脑上打开。一行一个配置
 * （`solinker_fingerprint_leases`），失效按 `heartbeat_at` 现算：超过 `FINGERPRINT_LEASE_TTL_MS` 没续期的行还在表里，
 * 但谁都可以接手，列表里也不再显示。
 */
type Input = ServerInputs['fingerprintLeases']
interface Row { fingerprint_id: string; device_id: string; device_name: string; since: Date; heartbeat_at: Date; live: boolean }

const ttl = `${FINGERPRINT_LEASE_TTL_MS} * interval '1 millisecond'`
const select = `SELECT l.fingerprint_id,l.device_id,d.name AS device_name,l.since,l.heartbeat_at,
  l.heartbeat_at > clock_timestamp() - ${ttl} AS live
  FROM solinker_fingerprint_leases l JOIN devices d ON d.id=l.device_id
  JOIN solinker_fingerprints f ON f.id=l.fingerprint_id`
const toLease = (row: Row): FingerprintLease => ({
  id: row.fingerprint_id, deviceId: row.device_id, deviceName: row.device_name,
  since: row.since.getTime(), heartbeatAt: row.heartbeat_at.getTime(),
})

/** 别的设备占着时的提示（桌面端原样显示，任务运行记录里也是这句）。 */
export const fingerprintInUseMessage = (deviceName: string) => `这个浏览器正在另一台电脑（${deviceName}）上打开`

/** NOTIFY 随占用事务提交，只通知同一账号下其他已连接的设备。 */
async function notifyLeaseChange(client: Queryable, ownerId: number, input: Input['acquire']) {
  await client.query(
    `SELECT pg_notify($1, json_build_object(
       'type', 'fingerprintLease', 'deviceId', d.id, 'fingerprintId', $4::varchar
     )::text)
     FROM devices d WHERE d.owner_id=$2 AND d.id<>$3
       AND EXISTS (SELECT 1 FROM solinker_device_connections c WHERE c.device_id=d.id)`,
    [DEVICE_CHANNEL, ownerId, input.deviceId, input.id])
}

export async function acquireFingerprintLease({ pool, ownerId }: Owner, input: Input['acquire']): Promise<FingerprintLease> {
  return transaction(pool, async (client) => {
    // 同一个配置的申请排队：两台电脑同时申请时后到的看得到先到的那一行。
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', ['solinker_fingerprint_leases', input.id])
    const { rowCount: found } = await client.query(
      'SELECT 1 FROM solinker_fingerprints WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL', [input.id, ownerId])
    if (!found) throw notFound('配置')
    const { rowCount: known } = await client.query('SELECT 1 FROM devices WHERE id=$1 AND owner_id=$2', [input.deviceId, ownerId])
    if (!known) throw notFound('设备')
    const { rows: [held] } = await client.query<Row>(`${select} WHERE l.fingerprint_id=$1 FOR UPDATE OF l`, [input.id])
    if (held?.live && held.device_id !== input.deviceId) throw conflict(fingerprintInUseMessage(held.device_name), 'in_use')
    // 同一台设备续期时 `since` 不变；接手失效的占用从现在算起。
    await client.query(
      `INSERT INTO solinker_fingerprint_leases(fingerprint_id,device_id) VALUES ($1,$2)
       ON CONFLICT (fingerprint_id) DO UPDATE SET device_id=EXCLUDED.device_id,heartbeat_at=clock_timestamp(),
         since=CASE WHEN solinker_fingerprint_leases.device_id=EXCLUDED.device_id
           AND solinker_fingerprint_leases.heartbeat_at > clock_timestamp() - ${ttl}
           THEN solinker_fingerprint_leases.since ELSE clock_timestamp() END`, [input.id, input.deviceId])
    const { rows: [row] } = await client.query<Row>(`${select} WHERE l.fingerprint_id=$1`, [input.id])
    if (!held?.live || held.since.getTime() !== row!.since.getTime()) await notifyLeaseChange(client, ownerId, input)
    return toLease(row!)
  })
}

export async function releaseFingerprintLease({ pool, ownerId }: Owner, input: Input['release']) {
  return transaction(pool, async (client) => {
    const { rowCount } = await client.query(
      `DELETE FROM solinker_fingerprint_leases l USING solinker_fingerprints f
       WHERE l.fingerprint_id=$1 AND l.device_id=$2 AND f.id=l.fingerprint_id AND f.owner_id=$3`, [input.id, input.deviceId, ownerId])
    if (rowCount) await notifyLeaseChange(client, ownerId, input)
    return { released: Boolean(rowCount) }
  })
}

export async function listFingerprintLeases({ pool, ownerId }: Owner, input: Input['list']): Promise<FingerprintLease[]> {
  const { rows } = await pool.query<Row>(
    `${select} WHERE f.owner_id=$1 AND f.deleted_at IS NULL AND l.fingerprint_id = ANY($2::varchar[])
     AND l.heartbeat_at > clock_timestamp() - ${ttl}`, [ownerId, input.ids])
  const byId = new Map(rows.map((row) => [row.fingerprint_id, toLease(row)]))
  return input.ids.flatMap((id) => byId.get(id) ?? [])
}
