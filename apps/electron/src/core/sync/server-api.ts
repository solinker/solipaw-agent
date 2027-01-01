import { RequestError } from '@solipaw/contracts'
import type { AccountService } from '../account/account'
import { serverCall, type ServerCallContext, type ServerClient } from './server-client'

/** Authenticated calls to `/api/rpc`: waits for the shared session renewal, maps errors to RequestError. */
export class ServerApi {
  constructor(private readonly account: Pick<AccountService, 'accessToken' | 'server'>) {}
  async call<T>(operation: (client: ServerClient, options: { context: ServerCallContext }) => Promise<T>): Promise<T> {
    const token = await this.account.accessToken()
    return serverCall(() => operation(this.account.server, { context: { token } }))
  }
}

/** 0 = network, 5xx, 401 (renewal pending), 429: retry later. Other 4xx: the server rejected the record. */
export function retryable(error: unknown): boolean {
  if (!(error instanceof RequestError)) return true
  return error.status === 0 || error.status === 401 || error.status === 429 || error.status >= 500
}
