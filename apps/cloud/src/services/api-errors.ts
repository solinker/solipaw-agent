import { APIError, type Config } from 'payload'
import { ZodError } from 'zod'
import { errorCodeForStatus, type APIErrorCode } from '@solipaw/contracts'

export function errorResponse(
  message: string,
  status: number,
  options: { code?: APIErrorCode; headers?: HeadersInit; details?: Record<string, unknown> } = {}
) {
  const headers = new Headers(options.headers)
  headers.set('Cache-Control', 'no-store')
  return Response.json(
    { ...options.details, error: message, code: options.code ?? errorCodeForStatus(status) },
    { status, headers }
  )
}

// Normalize at Payload's HTTP boundary, without changing access predicates used by Admin/Local API.
export const payloadAPIError: NonNullable<NonNullable<Config['hooks']>['afterError']>[number] = ({
  error,
  req,
  result,
}) => {
  const invalidInput = error instanceof ZodError
  const status = invalidInput
      ? 400
      : error instanceof APIError
        ? error.status
        : 500
  const message = invalidInput
      ? '提交的数据格式无效。'
      : status >= 500
        ? '服务暂时不可用，请稍后重试。'
        : (result?.errors[0]?.message ?? '请求失败，请重试。')
  req.responseHeaders ??= new Headers()
  req.responseHeaders.set('Cache-Control', 'no-store')
  return {
    status,
    response: {
      ...(status < 500 && !invalidInput ? result : {}),
      error: message,
      code: errorCodeForStatus(status),
      errors:
        invalidInput || status >= 500
          ? [{ message }]
          : (result?.errors ?? [{ message }]),
    },
  }
}
