/** Public application errors with stable HTTP status and messages. */
export type APIErrorCode =
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'SCHEMA_NOT_READY'
  | 'REQUEST_FAILED'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'INVALID_RESPONSE'
  | 'EMAIL_VERIFICATION_REQUIRED'
  | 'VERIFICATION_LINK_EXPIRED'
  | 'VERIFICATION_LINK_INVALID'
  | 'VERIFICATION_SESSION_EXPIRED'
  | 'PASSWORD_RESET_LINK_EXPIRED'
  | 'HUMAN_CHECK_REQUIRED'
  | 'HUMAN_CHECK_FAILED'

export function errorCodeForStatus(status: number): APIErrorCode {
  if (status === 401) return 'AUTH_REQUIRED'
  if (status === 403) return 'FORBIDDEN'
  if (status === 404) return 'NOT_FOUND'
  if (status === 409) return 'CONFLICT'
  if (status === 429) return 'RATE_LIMITED'
  if (status === 400 || status === 422) return 'VALIDATION_ERROR'
  if (status >= 500) return 'SERVICE_UNAVAILABLE'
  return 'REQUEST_FAILED'
}

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string = errorCodeForStatus(status),
    readonly retryAfterSeconds?: number,
    /** Machine-readable detail from the server (`ServerErrorData`). */
    readonly data?: unknown
  ) {
    super(message)
    this.name = 'RequestError'
  }
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function defaultMessage(status: number): string {
  if (status === 401) return '登录已过期，请重新登录。'
  if (status === 403) return '您无权执行此操作。'
  if (status === 404) return '请求的内容不存在或已不可访问。'
  if (status === 429) return '请求过于频繁，请稍后重试。'
  if (status >= 500) return '服务暂时不可用，请稍后重试。'
  return `请求失败（${status}）`
}

export async function responseError(response: Response): Promise<RequestError> {
  const body = record(await response.json().catch(() => null))
  const message = typeof body.error === 'string' && body.error.trim() ? body.error : undefined
  const header = response.headers.get('Retry-After')
  const seconds =
    header && /^\d+$/.test(header)
      ? Number(header)
      : header
        ? Math.ceil((Date.parse(header) - Date.now()) / 1000)
        : NaN
  const waits = [seconds, body.retryAfterSeconds].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
  )
  return new RequestError(
    response.status >= 500 && !['SERVICE_UNAVAILABLE', 'SCHEMA_NOT_READY'].includes(String(body.code))
      ? defaultMessage(response.status)
      : (message ?? defaultMessage(response.status)),
    response.status,
    typeof body.code === 'string' ? body.code : errorCodeForStatus(response.status),
    waits.length ? Math.min(86400, Math.ceil(Math.max(...waits))) : undefined,
    response.status >= 400 && response.status < 500 ? body.details : undefined
  )
}

export interface APIRequestOptions extends RequestInit {
  /** Public authentication endpoints must not trigger session expiration on failed login. */
  auth?: 'required' | 'public'
  timeoutMs?: number
}

/** Transport only: navigation and session ownership belong to the caller. Never retries writes. */
export function createAPIClient(config: {
  fetch: (path: string, options: RequestInit) => Promise<Response>
  beforeRequest?: (signal: AbortSignal) => Promise<void>
  sessionSignal?: () => AbortSignal
  onAuthRequired?: (error: RequestError) => void
}) {
  async function perform<T>(
    path: string,
    options: APIRequestOptions,
    consume: (response: Response) => Promise<T>
  ): Promise<T> {
    const { auth = 'required', timeoutMs = 30_000, ...init } = options
    const signals = [
      init.signal,
      auth === 'required' ? config.sessionSignal?.() : undefined,
    ].filter((signal): signal is AbortSignal => Boolean(signal))
    signals.push(AbortSignal.timeout(timeoutMs))
    const signal = AbortSignal.any(signals)
    const headers = new Headers(init.headers)
    if (typeof init.body === 'string' && !headers.has('Content-Type'))
      headers.set('Content-Type', 'application/json')
    try {
      signal.throwIfAborted()
      if (auth === 'required') await config.beforeRequest?.(signal)
      signal.throwIfAborted()
      const response = await config.fetch(path, {
        ...init,
        headers,
        signal,
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'error',
      })
      signal.throwIfAborted()
      if (!response.ok) {
        const error = await responseError(response)
        signal.throwIfAborted()
        throw error
      }
      const result = await consume(response)
      signal.throwIfAborted()
      return result
    } catch (error) {
      if (signal.aborted) {
        if (signal.reason?.name === 'TimeoutError')
          throw new RequestError('请求超时，请稍后重试。', 0, 'TIMEOUT')
        throw signal.reason
      }
      if (error instanceof RequestError) {
        if (auth === 'required' && error.status === 401)
          config.onAuthRequired?.(error)
        throw error
      }
      if (error instanceof SyntaxError)
        throw new RequestError('服务响应格式异常，请稍后重试。', 0, 'INVALID_RESPONSE')
      throw new RequestError('网络连接失败，请检查网络后重试。', 0, 'NETWORK_ERROR')
    }
  }
  return {
    blob: (path: string, options: APIRequestOptions = {}): Promise<Blob> =>
      perform(path, options, (response) => response.blob()),
    response: (path: string, options: APIRequestOptions = {}) =>
      perform(path, options, async (response) => response),
    json: <T>(path: string, options: APIRequestOptions = {}): Promise<T> =>
      perform(path, options, async (response) =>
        response.status === 204 ? (undefined as T) : ((await response.json()) as T)
      ),
  }
}
