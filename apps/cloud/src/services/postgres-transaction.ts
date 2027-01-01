import type { PostgresAdapter } from '@payloadcms/db-postgres'

export type DatabasePool = PostgresAdapter['pool']
type Pool = DatabasePool
export interface DatabaseClient {
  query: Pool['query']
  release(discard?: boolean): void
}

/** Scope lock/statement budgets to this transaction, never to the shared Payload pool. */
export async function postgresTransaction<T>(
  pool: Pool,
  operation: (client: DatabaseClient) => Promise<T>,
  readOnly = false
): Promise<T> {
  const client = await pool.connect()
  let discard = false
  try {
    await client.query(
      readOnly ? 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN'
    )
    await client.query("SET LOCAL lock_timeout = '3s'")
    await client.query("SET LOCAL statement_timeout = '5s'")
    const result = await operation(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      discard = true
    }
    throw error
  } finally {
    client.release(discard)
  }
}
