import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Notification } from 'pg'

type Pool = PostgresAdapter['pool']
export const DEVICE_CHANNEL = 'solinker_device_events'

export type DeviceNotice = { type: 'fingerprintLease'; deviceId: string; fingerprintId: string }
type Listener = (notice: DeviceNotice) => void

interface Hub {
  pool: Pool
  listeners: Map<string, Set<Listener>>
  client?: Promise<{ end(): Promise<void> }>
  retry?: ReturnType<typeof setTimeout>
}

// One LISTEN connection per process, shared by every SSE stream. Next can load this module more
// than once, so the hub lives on globalThis.
const key = Symbol.for('solipaw.device-events.hub')
const globals = globalThis as unknown as Record<symbol, Hub | undefined>

function connect(hub: Hub) {
  // A dedicated client outside the pool: LISTEN must keep one session for its lifetime.
  const pool = hub.pool as unknown as { Client: new (options: unknown) => import('pg').Client; options: unknown }
  const client = new pool.Client(pool.options)
  const ready = (async () => {
    client.on('notification', (message: Notification) => {
      if (message.channel !== DEVICE_CHANNEL || !message.payload) return
      try {
        const notice = JSON.parse(message.payload) as DeviceNotice
        if (notice.type !== 'fingerprintLease' || typeof notice.deviceId !== 'string' || typeof notice.fingerprintId !== 'string') return
        for (const listener of hub.listeners.get(notice.deviceId) ?? []) listener(notice)
      } catch {
        // Ignore malformed notifications; only this module publishes on the channel.
      }
    })
    const disconnected = () => { if (hub.client === ready) reconnect(hub) }
    client.on('error', disconnected)
    client.on('end', disconnected)
    await client.connect()
    await client.query(`LISTEN ${DEVICE_CHANNEL}`)
    return client
  })()
  ready.catch(() => { if (hub.client === ready) reconnect(hub) })
  return ready
}

function reconnect(hub: Hub) {
  if (hub.retry) return
  const previous = hub.client
  hub.client = undefined
  void previous?.then((client) => client.end()).catch(() => undefined)
  if (!hub.listeners.size) return
  hub.retry = setTimeout(() => {
    hub.retry = undefined
    if (hub.listeners.size) hub.client ??= connect(hub)
  }, 1000)
  hub.retry.unref?.()
}

/** Registers a listener for one device; the returned function unregisters it. */
export async function subscribeDevice(pool: Pool, deviceId: string, listener: Listener) {
  const hub: Hub = (globals[key] ??= { pool, listeners: new Map<string, Set<Listener>>() })
  hub.pool = pool
  let set = hub.listeners.get(deviceId)
  if (!set) hub.listeners.set(deviceId, (set = new Set<Listener>()))
  set.add(listener)
  const unsubscribe = () => {
    set!.delete(listener)
    if (!set!.size) hub.listeners.delete(deviceId)
    if (!hub.listeners.size && hub.client) {
      const client = hub.client
      hub.client = undefined
      void client.then((value) => value.end()).catch(() => undefined)
    }
  }
  hub.client ??= connect(hub)
  try {
    await hub.client
    return unsubscribe
  } catch (error) {
    unsubscribe()
    throw error
  }
}
