import { randomUUID } from 'node:crypto'
import type { Device, ServerInputs } from '@solipaw/api'
import { desktopRolloutGroup } from '../desktop-rollout'
import { installationKey } from '../user-devices'
import { iso, notFound, transaction, type Owner } from './db'

type Input = ServerInputs['devices']
interface Row { id: string; name: string; platform: Device['platform']; app_version: string; last_seen_at: Date; created_at: Date }
const columns = 'id,name,platform,app_version,last_seen_at,created_at'
const toDevice = (row: Row): Device => ({
  id: row.id, name: row.name, platform: row.platform, appVersion: row.app_version,
  lastSeenAt: iso(row.last_seen_at), createdAt: iso(row.created_at),
})

export async function registerDevice({ pool, ownerId }: Owner, input: Input['register']): Promise<Device> {
  // The user-chosen name survives re-registration; platform, version and update ID follow the installation.
  // A reported update failure is cleared once the installation starts with another version.
  const updateId = input.updateId?.toLowerCase() ?? null
  const { rows } = await pool.query<Row>(
    `INSERT INTO devices(id,owner_id,installation_key,name,platform,app_version,update_id,rollout_group,last_seen_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp())
     ON CONFLICT (owner_id,installation_key) DO UPDATE SET platform=EXCLUDED.platform,
       update_error=CASE WHEN devices.app_version=EXCLUDED.app_version THEN devices.update_error END,
       update_error_at=CASE WHEN devices.app_version=EXCLUDED.app_version THEN devices.update_error_at END,
       app_version=EXCLUDED.app_version,update_id=EXCLUDED.update_id,rollout_group=EXCLUDED.rollout_group,
       last_seen_at=clock_timestamp(),updated_at=clock_timestamp()
     RETURNING ${columns}`,
    [randomUUID(), ownerId, installationKey(input.installationId), input.name, input.platform, input.appVersion,
      updateId, updateId === null ? null : desktopRolloutGroup(updateId)])
  return toDevice(rows[0]!)
}

export async function listDevices({ pool, ownerId }: Owner): Promise<Device[]> {
  const { rows } = await pool.query<Row>(
    `SELECT ${columns} FROM devices WHERE owner_id=$1 ORDER BY last_seen_at DESC, id`, [ownerId])
  return rows.map(toDevice)
}

export async function renameDevice({ pool, ownerId }: Owner, input: Input['rename']): Promise<Device> {
  const { rows } = await pool.query<Row>(
    `UPDATE devices SET name=$3,updated_at=clock_timestamp() WHERE id=$1 AND owner_id=$2 RETURNING ${columns}`,
    [input.id, ownerId, input.name])
  if (!rows[0]) throw notFound('设备')
  return toDevice(rows[0])
}

export async function removeDevice({ pool, ownerId }: Owner, input: Input['remove']) {
  await transaction(pool, async (client) => {
    const device = await client.query('SELECT 1 FROM devices WHERE id=$1 AND owner_id=$2 FOR UPDATE', [input.id, ownerId])
    if (!device.rowCount) throw notFound('设备')
    await client.query('DELETE FROM devices WHERE id=$1', [input.id])
  })
  return { removed: true as const }
}
