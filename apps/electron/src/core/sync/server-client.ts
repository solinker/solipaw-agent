import { createORPCClient, ORPCError } from '@orpc/client'
import { RPCLink } from '@orpc/client/fetch'
import type { ContractRouterClient } from '@orpc/contract'
import { SERVER_RPC_PATH, type ServerContract } from '@solipaw/api'
import { RequestError } from '@solipaw/contracts'

export type FetchLike = (input: Request | string, init?: RequestInit) => Promise<Response>
export interface ServerCallContext {
  /** 访问 JWT；需要登录的过程才携带。 */
  token?: string
}
export type ServerClient = ContractRouterClient<ServerContract, ServerCallContext>

const TIMEOUT = 15_000
// 50 MiB 在 512 KiB/s 的上行约需 100 秒，还要留出服务端检查桶、写入和核验对象的时间。
const FILE_TIMEOUT = 4 * 60_000

function requestTimeout([service, operation]: readonly string[]) {
  if ((service === 'fingerprintSnapshots' || service === 'fingerprintExtensions')
    && (operation === 'upload' || operation === 'download')) return FILE_TIMEOUT
  return TIMEOUT
}

/** desktop → server 的 oRPC 客户端（`/api/rpc`）。 */
export function createServerClient(origin: string, fetch: FetchLike): ServerClient {
  return createORPCClient(
    new RPCLink<ServerCallContext>({
      url: new URL(SERVER_RPC_PATH, origin).href,
      headers: ({ context }) => (context.token ? { authorization: `Bearer ${context.token}` } : {}),
      fetch: (request, _init, _options, path) => fetch(request, {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(requestTimeout(path))]), redirect: 'error',
      }),
    })
  )
}

/** 统一成带 HTTP 状态的 RequestError：网络错误为 0，只有 401 会让会话失效。 */
export async function serverCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    if (error instanceof ORPCError) throw new RequestError(error.message, error.status, error.code, undefined, error.data)
    if (error instanceof RequestError) throw error
    throw new RequestError('服务器暂时无法连接，请检查网络后重试。', 0, 'NETWORK_ERROR')
  }
}

/** Google 桌面登录等仍是 REST 的账号接口：POST JSON，不携带 Cookie。 */
export function createRestClient(origin: string, fetch: FetchLike) {
  return async (pathname: string, body: unknown): Promise<Record<string, unknown>> => {
    let response: Response
    try {
      response = await fetch(new URL(pathname, origin).href, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    } catch {
      throw new RequestError('登录服务暂时不可用，请稍后重试。', 0, 'NETWORK_ERROR')
    }
    if (!response.ok) {
      const body: unknown = response.status < 500 ? await response.json().catch(() => null) : null
      const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error.slice(0, 200)
        : '登录服务暂时不可用，请稍后重试。'
      throw new RequestError(message, response.status)
    }
    return (await response.json()) as Record<string, unknown>
  }
}
