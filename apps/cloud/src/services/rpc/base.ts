import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { implement, ORPCError } from '@orpc/server'
import { serverContract, type ServerErrorData } from '@solipaw/api'
import { APIError } from 'payload'
import { ZodError } from 'zod'
import { getAPIContext } from '../api'
import { DatabaseSchemaError } from '../database-schema'
import type { Owner } from '../business/db'

export interface RPCContext {
  request: Request
}

const codes: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  423: 'LOCKED',
  429: 'TOO_MANY_REQUESTS',
  503: 'SERVICE_UNAVAILABLE',
}

/** Raised by services for client-visible failures with a contract `reason`. */
export function rpcError(code: 'BAD_REQUEST' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN' | 'SERVICE_UNAVAILABLE', message: string, data?: ServerErrorData) {
  return new ORPCError(code, { message, ...(data ? { data } : {}) })
}

/** Same public mapping as the REST `apiError`: messages of 5xx failures never leave the server. */
export function toRPCError(error: unknown): ORPCError<string, unknown> {
  if (error instanceof ORPCError) return error
  if (error instanceof DatabaseSchemaError) return new ORPCError('SERVICE_UNAVAILABLE', { message: error.message })
  if (error instanceof ZodError)
    return new ORPCError('BAD_REQUEST', { message: '输入格式不正确', data: { issues: error.issues } })
  if (error instanceof APIError) {
    const status = error.status
    const code = codes[status] ?? (status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST')
    return new ORPCError(code, { status, message: status >= 500 ? '服务暂时不可用，请稍后重试' : error.message })
  }
  console.error(JSON.stringify({ event: 'rpc_unhandled_error', name: error instanceof Error ? error.name : typeof error }))
  return new ORPCError('INTERNAL_SERVER_ERROR', { message: '服务暂时不可用，请稍后重试' })
}

export const pub = implement(serverContract)
  .$context<RPCContext>()
  .use(async ({ next }) => {
    try {
      return await next()
    } catch (error) {
      throw toRPCError(error)
    }
  })

/** Product account with a verified email (Payload JWT via `Authorization: Bearer` or the Cloud product cookie). */
export const authed = pub.use(async ({ context, next }) => {
  const { payload, req } = await getAPIContext(context.request)
  const user = req.user!
  const owner: Owner = { pool: (payload.db as unknown as PostgresAdapter).pool, ownerId: Number(user.id) }
  return next({ context: { payload, req, user, owner } })
})
