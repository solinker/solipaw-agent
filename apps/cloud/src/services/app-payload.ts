import { getPayload } from 'payload'
import { assertCurrentDatabase } from './database-schema'

export async function getAppPayload() {
  const { default: config } = await import('../payload.config')
  const payload = await getPayload({ config })
  await assertCurrentDatabase(payload.db.pool)
  return payload
}
