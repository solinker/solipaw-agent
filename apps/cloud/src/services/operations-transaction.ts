import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import { APIError, type PayloadRequest } from 'payload'

export type OperationsTransaction = PostgresAdapter['sessions'][string]['db']

/** The operations console and direct Payload writes must check dependencies in the same lock order. */
export async function lockOperationsTransaction(req: PayloadRequest) {
  const transactionID = await req.transactionID
  const session = (req.payload.db.sessions as PostgresAdapter['sessions'])?.[String(transactionID)]
  if (!session) throw new APIError('后台事务暂时不可用', 503)
  await session.db.execute(sql`SELECT pg_advisory_xact_lock(601205, 1)`)
  return session.db
}

export async function withOperationsTransaction<T>(req: PayloadRequest, work: (transaction: OperationsTransaction) => Promise<T>) {
  const transactionID = await req.payload.db.beginTransaction()
  if (!transactionID) throw new APIError('后台事务暂时不可用', 503)
  req.transactionID = transactionID
  try {
    const result = await work(await lockOperationsTransaction(req))
    await req.payload.db.commitTransaction(transactionID)
    return result
  } catch (error) {
    await req.payload.db.rollbackTransaction(transactionID)
    throw error
  } finally { delete req.transactionID }
}
