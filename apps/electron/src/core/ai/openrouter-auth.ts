import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { openRouterEndpoint } from '@solipaw/contracts/ai-catalog'
import type { ModelConnection } from '@solipaw/api/desktop'
import { boundedJSON, checkKey, ModelRequestError } from './transport'

const failed = () => new ModelRequestError('OpenRouter 授权失败，请重新授权或手动填写密钥。')
const expired = () => new ModelRequestError('授权已失效，请重新授权。')

// A new, single-use path binds the browser callback to this request. The verifier never leaves Core
// except in the TLS exchange with OpenRouter, and no browser cookies accompany that exchange.
async function callback(open: (url: string) => void, challenge: string, signal: AbortSignal) {
  const path = '/authorize/' + randomBytes(32).toString('hex')
  const server = createServer({ maxHeaderSize: 16384, requestTimeout: 10000 })
  try {
    return await new Promise<string>((resolve, reject) => {
      const stop = () => reject(signal.reason)
      signal.throwIfAborted()
      signal.addEventListener('abort', stop, { once: true })
      server.once('close', () => signal.removeEventListener('abort', stop))
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (!address || typeof address === 'string' || signal.aborted) return reject(failed())
        const origin = 'http://localhost:' + address.port
        server.on('request', (request, response) => {
          const url = URL.parse(request.url ?? '', origin)
          response.setHeader('Cache-Control', 'no-store')
          response.setHeader('Content-Security-Policy', "default-src 'none'")
          response.setHeader('Referrer-Policy', 'no-referrer')
          if (request.method !== 'GET' || request.headers.host !== 'localhost:' + address.port ||
              url?.origin !== origin || url.pathname !== path) {
            response.writeHead(404).end()
            return
          }
          const code = url.searchParams.get('code')
          const ok = code && code.length <= 4096 && url.searchParams.getAll('code').length === 1 && !url.searchParams.has('error')
          response.setHeader('Content-Type', 'text/plain; charset=utf-8')
          response.end(ok ? '授权回调已收到，请返回应用确认并保存。' : '未完成授权，请返回应用重试。')
          if (ok) resolve(code)
          else reject(failed())
        })
        const url = new URL('https://openrouter.ai/auth')
        url.searchParams.set('callback_url', origin + path)
        url.searchParams.set('code_challenge_method', 'S256')
        url.searchParams.set('code_challenge', challenge)
        try { open(url.href) } catch { reject(failed()) }
      })
    })
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

export class OpenRouterAuth {
  private readonly stop = new AbortController()
  private readonly tickets = new Map<string, { scope: string; key: string; timer: NodeJS.Timeout; until: number }>()
  private waiting = false
  constructor(private open: (url: string) => void, private request: typeof fetch = fetch) {}

  async authorize(scope: string, cancel: AbortSignal) {
    if (this.waiting) throw new ModelRequestError('已有授权正在进行。')
    this.waiting = true
    const signal = AbortSignal.any([cancel, this.stop.signal, AbortSignal.timeout(180_000)])
    try {
      const verifier = randomBytes(48).toString('base64url')
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      const code = await callback(this.open, challenge, signal)
      signal.throwIfAborted()
      const response = await this.request(openRouterEndpoint + '/auth/keys', {
        method: 'POST', signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
      })
      if (!response.ok) { await response.body?.cancel(); throw failed() }
      const { key } = await boundedJSON(response, failed)
      if (typeof key !== 'string') throw failed()
      checkKey(key)
      signal.throwIfAborted()
      const authorization = randomUUID()
      const timer = setTimeout(() => this.discard(scope, authorization), 600_000)
      timer.unref()
      this.tickets.set(authorization, { key, scope, timer, until: Date.now() + 600_000 })
      return { authorization }
    } catch {
      if (signal.aborted) throw expired()
      throw failed()
    } finally { this.waiting = false }
  }

  resolve(input: ModelConnection) {
    const ticket = input.authorization && this.tickets.get(input.authorization)
    if (!ticket || ticket.scope !== input.scope || Date.now() >= ticket.until ||
        input.apiKey !== undefined || input.baseURL !== openRouterEndpoint || (input.protocol ?? 'openai-chat') !== 'openai-chat')
      throw expired()
    return ticket.key
  }

  discard(scope: string, id: string) {
    const ticket = this.tickets.get(id)
    if (ticket?.scope !== scope) return
    clearTimeout(ticket.timer)
    this.tickets.delete(id)
  }

  close() {
    this.stop.abort()
    for (const ticket of this.tickets.values()) clearTimeout(ticket.timer)
    this.tickets.clear()
  }
}
