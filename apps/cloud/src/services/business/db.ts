import type { ServerErrorData } from '@solipaw/api'
import { rpcError } from '../rpc/base'
import { postgresTransaction, type DatabaseClient, type DatabasePool } from '../postgres-transaction'

export type Pool = DatabasePool
export type Queryable = Pick<DatabaseClient, 'query'>
export interface Owner { pool: Pool; ownerId: number }

export const DEFAULT_PAGE = 50

export const iso = (value: Date | string) => new Date(value).toISOString()
export const isoOrNull = (value: Date | string | null) => (value === null ? null : iso(value))

/** Short transaction with bounded lock and statement timeouts. */
export const transaction = <T>(pool: Pool, work: (client: Queryable) => Promise<T>) => postgresTransaction(pool, work)

export const notFound = (what: string) => rpcError('NOT_FOUND', `${what}不存在`)
export const conflict = (message: string, reason: NonNullable<ServerErrorData['reason']>) =>
  rpcError('CONFLICT', message, { reason })
export const invalid = (message: string, data: ServerErrorData) => rpcError('BAD_REQUEST', message, data)

/** Opaque keyset cursor: base64url of the last row's sort values. */
function encodeCursor(values: (string | number)[]): string {
  return Buffer.from(JSON.stringify(values)).toString('base64url')
}
export function decodeCursor(cursor: string | undefined, types: ('string' | 'number')[]): (string | number)[] | undefined {
  if (cursor === undefined) return undefined
  try {
    const values: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (Array.isArray(values) && values.length === types.length && values.every((value, index) => typeof value === types[index]))
      return values as (string | number)[]
  } catch {
    // fall through
  }
  throw rpcError('BAD_REQUEST', '分页游标无效')
}

/** `rows` were fetched with `limit + 1`; the extra row only signals another page. */
export function pageOf<R, T>(rows: R[], limit: number, map: (row: R) => T, cursorOf: (row: R) => (string | number)[]) {
  const visible = rows.slice(0, limit)
  return {
    items: visible.map(map),
    nextCursor: rows.length > limit && visible.length ? encodeCursor(cursorOf(visible.at(-1)!)) : null,
  }
}
