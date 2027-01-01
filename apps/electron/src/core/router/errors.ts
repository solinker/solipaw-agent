import { ORPCError } from '@orpc/server'
import { RequestError } from '@solipaw/contracts'
import { AccountError } from '../account/account'

/** 服务器错误映射为 oRPC 状态。 */
function businessError(error: unknown): ORPCError<string, unknown> {
  if (error instanceof ORPCError) return error
  if (error instanceof RequestError) {
    const code = error.status === 401 ? 'UNAUTHORIZED' : error.status === 403 ? 'FORBIDDEN' : error.status === 404 ? 'NOT_FOUND' : error.status === 409 ? 'CONFLICT'
      : error.status === 0 || error.status >= 500 ? 'SERVICE_UNAVAILABLE' : 'BAD_REQUEST'
    return new ORPCError(code, { message: error.message, data: { status: error.status, ...(error.data as object | undefined) } })
  }
  return new ORPCError('BAD_REQUEST', { message: error instanceof Error ? error.message : String(error) })
}

export async function business<T>(operation: () => T | Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    throw businessError(error)
  }
}

const ACCOUNT_CODES = { unavailable: 'SERVICE_UNAVAILABLE', busy: 'CONFLICT' } as const

export async function accountCall<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof AccountError)
      throw new ORPCError(ACCOUNT_CODES[error.reason], { message: error.message, data: { reason: error.reason } })
    throw new ORPCError('SERVICE_UNAVAILABLE', { message: error instanceof Error ? error.message : '登录服务暂时不可用', data: { reason: 'unavailable' } })
  }
}
