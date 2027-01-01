import { randomUUID } from 'node:crypto'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { DeviceEvent } from '@solipaw/api'
import { decodeJwt } from 'jose'
import { apiError, getAPIContext } from '../api'
import { subscribeDevice } from './hub'

type Pool = PostgresAdapter['pool']
const HEARTBEAT_MS = 25_000
const MAX_STREAM_MS = 3_600_000

function lifetime(request: Request) {
  const bearer = /^(?:Bearer|JWT) (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1]
  try {
    const exp = bearer ? decodeJwt(bearer).exp : undefined
    if (typeof exp === 'number') return Math.max(1000, Math.min(MAX_STREAM_MS, exp * 1000 - Date.now()))
  } catch {
    // Payload already verified the credential; fall back to the maximum.
  }
  return MAX_STREAM_MS
}

/** `GET /api/devices/{id}/events`: the device's push channel (packages/api `deviceEventsPath`). */
export async function openDeviceEvents(request: Request, deviceId: string): Promise<Response> {
  let pool: Pool, ownerId: number, sessionId: unknown
  try {
    const { payload, req } = await getAPIContext(request)
    pool = (payload.db as unknown as PostgresAdapter).pool
    ownerId = Number(req.user!.id)
    sessionId = '_sid' in req.user! ? req.user!._sid : undefined
    const owned = await pool.query('SELECT 1 FROM devices WHERE id=$1 AND owner_id=$2', [deviceId, ownerId])
    if (!owned.rowCount) return Response.json({ error: '设备不存在', code: 'NOT_FOUND' }, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return apiError(error)
  }
  const connectionId = randomUUID()
  const encoder = new TextEncoder()
  let unsubscribe: (() => void) | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  let closed = false
  let output: ReadableStreamDefaultController<Uint8Array> | undefined
  const send = (event: DeviceEvent) => output?.enqueue(encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`))
  const close = async () => {
    if (closed) return
    closed = true
    clearInterval(heartbeat)
    clearTimeout(expiry)
    request.signal.removeEventListener('abort', onAbort)
    unsubscribe?.()
    await pool.query('DELETE FROM solinker_device_connections WHERE id=$1', [connectionId]).catch(() => undefined)
    try { output?.close() } catch { /* already closed */ }
  }
  const onAbort = () => void close()

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      output = controller
      request.signal.addEventListener('abort', onAbort, { once: true })
      try {
        await pool.query('INSERT INTO solinker_device_connections(id,device_id) VALUES ($1,$2)', [connectionId, deviceId])
        await pool.query('UPDATE devices SET last_seen_at=clock_timestamp() WHERE id=$1', [deviceId])
        unsubscribe = await subscribeDevice(pool, deviceId, (notice) => {
          if (closed) return
          send({ type: 'fingerprintLease', fingerprintId: notice.fingerprintId })
        })
        // The request may have been cancelled while the dedicated LISTEN client connected.
        if (closed) {
          unsubscribe()
          return
        }
      } catch {
        await close()
        return
      }
      send({ type: 'ready', deviceId, connectionId })
      heartbeat = setInterval(() => void (async () => {
        try {
          const alive = await pool.query(`SELECT 1 FROM users_sessions s JOIN devices d ON d.owner_id=s._parent_id
            WHERE s.id=$1 AND s._parent_id=$2 AND d.id=$3 AND s.expires_at>clock_timestamp()`,
          [sessionId, ownerId, deviceId])
          if (!alive.rowCount) return void close()
          await pool.query('UPDATE solinker_device_connections SET seen_at=clock_timestamp() WHERE id=$1', [connectionId])
          await pool.query('UPDATE devices SET last_seen_at=clock_timestamp() WHERE id=$1', [deviceId])
          output?.enqueue(encoder.encode(': ping\n\n'))
        } catch {
          await close()
        }
      })(), HEARTBEAT_MS)
      expiry = setTimeout(() => void close(), lifetime(request))
    },
    cancel: () => close(),
  })
  return new Response(body, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' },
  })
}
