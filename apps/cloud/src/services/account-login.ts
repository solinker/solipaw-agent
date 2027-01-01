import type { PayloadRequest } from 'payload'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { z } from 'zod'
import { lockAccount } from './login-secrets'

export const loginInput = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    password: z.string().min(1).max(128),
  })
  .strict()

/** Payload writes the user's entire sessions array. Serialize app logins with renewal/password
 * mutations before Payload reads that array, while retaining its native password/lockout logic. */
export async function loginAccount(req: PayloadRequest, input: z.infer<typeof loginInput>) {
  const pool = (req.payload.db as unknown as PostgresAdapter).pool
  const owner = (
    await pool.query<{ id: number }>('SELECT id FROM users WHERE email = $1', [input.email])
  ).rows[0]
  const login = () =>
    req.payload.login({ collection: 'users', data: input, req, overrideAccess: false })
  if (!owner) return login()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SET LOCAL lock_timeout = '3s'")
    await client.query("SET LOCAL statement_timeout = '5s'")
    await lockAccount(client, owner.id)
    // The lock connection owns no user rows. Payload keeps its own transaction and persists
    // failed password attempts independently; rolling back this lock cannot erase those attempts.
    const result = await login()
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
