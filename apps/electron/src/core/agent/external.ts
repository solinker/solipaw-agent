import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { z } from 'zod'
import type { PageControl, ExternalEvent } from '@solipaw/api/desktop'
import type { BrowserTask, BrowserTasks } from './browser-task'
import { ModelRequestError } from '../ai/transport'

const duration = 15 * 60_000
const payload = z.strictObject({
  name: z.string().regex(/^browser_[a-z_]{1,40}$/),
  arguments: z.record(z.string(), z.unknown()),
})
const maxBody = 128 * 1024
type Owner = { scope: string; id: string; port?: AbortSignal }
type Active = Owner & { task: BrowserTask; abort(message?: string): void }
const disconnected = '连接已断开。'

function respond(res: ServerResponse, status: number, text = 'Request rejected') {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Connection': 'close',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
  })
  res.end(JSON.stringify(status === 200 ? { text } : { error: text }))
}

// This short-lived loopback endpoint is private to one desktop grant, not a general browser RPC.
// Do not accept browser-initiated requests, DNS aliases, query credentials or ambient cookies.
async function openBridge(active: Active, signal: AbortSignal) {
  const secret = randomBytes(32).toString('base64url')
  const credential = Buffer.from('Bearer ' + secret)
  let busy = false
  let budget = 120
  let port = 0
  async function serve(req: IncomingMessage, res: ServerResponse) {
    const headers = req.headers
    if (signal.aborted) return respond(res, 503)
    if (!port || headers.host !== '127.0.0.1:' + port || headers.origin !== undefined ||
        headers.referer !== undefined || headers['sec-fetch-mode'] !== undefined || headers.cookie !== undefined)
      return respond(res, 403)
    if (req.method !== 'POST' || req.url !== '/v1/tool') return respond(res, 404)
    const supplied = Buffer.from(headers.authorization ?? '')
    if (supplied.length !== credential.length || !timingSafeEqual(supplied, credential)) return respond(res, 401)
    if (headers['content-type'] !== 'application/json' || headers['transfer-encoding'] ||
        !headers['content-length']) return respond(res, 400)
    if (Number(headers['content-length']) > maxBody) return respond(res, 413)
    if (!budget) return respond(res, 429)
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString('utf8')
    const request = payload.safeParse(JSON.parse(body))
    if (!request.success || JSON.stringify(request.data).includes(secret)) return respond(res, 400)
    if (signal.aborted || res.destroyed) return respond(res, 503)
    if (busy) return respond(res, 409)
    if (budget <= 0) return respond(res, 429)
    budget--
    busy = true
    const interrupt = () => { if (!res.writableEnded) active.abort('外部请求已取消，连接已断开。') }
    res.once('close', interrupt)
    const timer = setTimeout(() => active.abort('外部请求超时，连接已断开。'), 115_000)
    try {
      const result = await active.task.call(request.data.name, request.data.arguments)
      if (signal.aborted || result.includes(secret)) return respond(res, 403)
      respond(res, 200, result)
    } catch {
      respond(res, 422, 'Unable to verify the action. Inspect the page before continuing.')
    } finally {
      clearTimeout(timer)
      res.off('close', interrupt)
      busy = false
    }
  }
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5000, maxHeaderSize: 4096 }, (req, res) => {
    req.on('error', () => res.destroy())
    res.on('error', () => res.destroy())
    void serve(req, res).catch(() => respond(res, 400))
  })
  server.maxConnections = 8
  server.maxRequestsPerSocket = 1
  const close = () => { server.close(); server.closeAllConnections() }
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    server.on('error', () => active.abort())
    signal.throwIfAborted()
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No loopback address')
    port = address.port
    signal.addEventListener('abort', close, { once: true })
    return port + '.' + secret
  } catch (error) {
    close()
    throw error
  }
}

/** At most one external connection per desktop. Credentials are never persisted or issued to a second port. */
export class ExternalSessions {
  private active?: Active
  constructor(private readonly tasks: BrowserTasks) {}

  reset() { this.active?.abort() }
  private match({ id, scope, port }: Owner) {
    const owner = this.active
    if (owner && owner.id === id && owner.scope === scope && owner.port === port) return owner
  }

  stop(owner: Owner) {
    const active = this.match(owner)
    active?.abort()
    return !!active
  }

  control(input: Omit<PageControl, 'replyId'>, port?: AbortSignal) {
    const active = this.match({ ...input, port })
    return active?.task.control({ ...input, replyId: input.id }) ?? false
  }

  async *connect(owner: Owner, profileId: string, signal?: AbortSignal): AsyncGenerator<ExternalEvent> {
    if (this.active) {
      yield { type: 'closed', message: '已有外部连接，请先断开。' }
      return
    }
    const controller = new AbortController()
    const lifetime = AbortSignal.any([controller.signal, ...[signal, owner.port].filter((s): s is AbortSignal => !!s)])
    if (lifetime.aborted) return
    const events: ExternalEvent[] = []
    let wake: (() => void) | undefined
    const publish = (event: ExternalEvent) => {
      if (lifetime.aborted) return
      events.push(event)
      wake?.()
    }
    let message = disconnected
    const abort = (reason = disconnected) => {
      if (!lifetime.aborted) message = reason
      controller.abort()
    }
    const thread = randomUUID()
    const task = this.tasks.create(owner.scope, thread, profileId, () => abort())
    const active = this.active = { ...owner, abort, task }
    const expiresAt = Date.now() + duration
    const timeout = setTimeout(() => abort('临时授权已到期。'), duration)
    lifetime.addEventListener('abort', () => wake?.(), { once: true })
    const opening = task.open(lifetime, progress => publish({ type: 'progress', progress }))
      .then(async () => {
        lifetime.throwIfAborted()
        const session = await openBridge(active, lifetime)
        publish({ type: 'ready', session, expiresAt })
      }).catch(error => abort(error instanceof ModelRequestError ? error.message : '无法启动本机连接。'))
    try {
      while (!lifetime.aborted) {
        const event = events.shift()
        if (event) yield event
        else await new Promise<void>(resolve => { wake = resolve })
      }
    } finally {
      clearTimeout(timeout)
      abort()
      await opening
      await task.close()
      this.tasks.forget(owner.scope, thread)
      if (this.active === active) this.active = undefined
    }
    yield { type: 'closed', message }
  }
}
