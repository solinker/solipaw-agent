import { createHash, createHmac } from 'node:crypto'
import type { DeviceIdentity } from '@solipaw/contracts'
import type { DatabaseClient } from './postgres-transaction'

/** Rotating PAYLOAD_SECRET starts a fresh device history; old keys simply stop matching. */
function key(): Buffer {
  const secret = process.env.PAYLOAD_SECRET?.trim()
  if (!secret) throw new Error('PAYLOAD_SECRET is required for device identity')
  return createHash('sha256').update(`solipaw-device-identity:${secret}`).digest()
}
const keyed = (purpose: string, value: string) => createHmac('sha256', key()).update(`${purpose}:${value}`).digest('hex')

/** Keyed installation identity; the raw installation ID is never stored. */
export const installationKey = (installationId: string) => keyed('installation', installationId)

/** Called inside every desktop-session transaction, to record the installation. */
export async function recordUserDevice(client: Pick<DatabaseClient, 'query'>, userId: number, device: DeviceIdentity): Promise<void> {
  await client.query(
    `INSERT INTO solinker_user_devices (user_id, installation_key, machine_key) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, installation_key) DO UPDATE SET last_seen_at = clock_timestamp(),
       machine_key = COALESCE(EXCLUDED.machine_key, solinker_user_devices.machine_key)`,
    [userId, installationKey(device.installationId), device.machineHash ? keyed('machine', device.machineHash) : null]
  )
}
