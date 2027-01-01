import { APIError } from 'payload'

export const MAX_ACCOUNT_REQUEST_BYTES = 16 * 1024

export class AccountRequestError extends APIError {}

/** Shared input boundary for registration, account settings and password changes. */
export async function readAccountRequest(request: Request, maxBytes = MAX_ACCOUNT_REQUEST_BYTES): Promise<unknown> {
  if (
    request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json'
  )
    throw new AccountRequestError('请使用 JSON 格式提交信息', 415)
  if (Number(request.headers.get('content-length')) > maxBytes)
    throw new AccountRequestError('提交内容过大', 413)
  if (!request.body) throw new AccountRequestError('请填写需要提交的信息', 400)
  if (request.signal.aborted) throw new AccountRequestError('请求已取消', 499)
  const reader = request.body.getReader()
  let timedOut = false
  const cancel = () => {
    void reader.cancel().catch(() => {})
  }
  const timer = setTimeout(() => {
    timedOut = true
    cancel()
  }, 10_000)
  request.signal.addEventListener('abort', cancel, { once: true })
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (timedOut) throw new AccountRequestError('发送信息超时，请重试', 408)
      if (request.signal.aborted) throw new AccountRequestError('请求已取消', 499)
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBytes) {
        cancel()
        throw new AccountRequestError('提交内容过大', 413)
      }
      chunks.push(value)
    }
    const buffer = new Uint8Array(bytes)
    let offset = 0
    for (const chunk of chunks) {
      buffer.set(chunk, offset)
      offset += chunk.byteLength
    }
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer))
    } catch {
      throw new AccountRequestError('提交内容必须为有效 JSON', 400)
    }
  } finally {
    clearTimeout(timer)
    request.signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}
