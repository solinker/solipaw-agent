import { hostname } from 'node:os'
import { deviceEventSchema, deviceEventsPath, type DeviceEvent } from '@solipaw/api'
import { RequestError } from '@solipaw/contracts'
import type { CoreConfig } from '../../shared/core-protocol'
import type { KeyValueRepository } from '../storage/repositories'
import { retryable, type ServerApi } from '../sync/server-api'
import type { FetchLike } from '../sync/server-client'
import { LeaseChanges } from './lease-changes'
import type { DeviceIdentityStore } from '../account/session/device-identity'

/** 设备登记与配置租约事件通道，跟随登录会话。 */
export class BrowserDevices {
  private registration?: { owner: string; id: string }
  private channel?: DeviceChannel
  private waiting?: Promise<string | null>
  private generation = 0
  readonly leaseChanges = new LeaseChanges(() => this.channel?.connected ?? false)

  constructor(private readonly options: {
    server: ServerApi
    keyValues: KeyValueRepository
    identity: DeviceIdentityStore
    config: CoreConfig
    owner(): Promise<string | null>
    token(): Promise<string>
    fetch: FetchLike
    log(level: 'info' | 'warn', event: string, detail?: string): void
  }) {}

  ensure(refresh = false): Promise<string | null> {
    if (this.waiting) return this.waiting
    const generation = this.generation
    const pending = this.register(generation, refresh).finally(() => {
      if (this.waiting === pending) this.waiting = undefined
    })
    this.waiting = pending
    return pending
  }

  private async register(generation: number, refresh: boolean) {
    const owner = await this.options.owner()
    if (!owner || generation !== this.generation) return null
    const existing = this.registration?.owner === owner ? this.registration.id : null
    if (existing && !refresh) {
      this.channel?.start()
      return existing
    }
    const key = `device:${owner}`
    let id: string | null
    try {
      const { installationId } = await this.options.identity.read()
      if (generation !== this.generation) return null
      const device = await this.options.server.call((client, call) => client.devices.register({
        installationId,
        name: hostname().slice(0, 100) || '我的电脑',
        platform: this.options.config.platform,
        appVersion: this.options.config.version,
        updateId: this.options.config.updateId,
      }, call))
      if (generation !== this.generation) return null
      id = device.id
      this.options.keyValues.set(key, id)
    } catch (error) {
      if (!retryable(error)) throw error
      id = this.options.keyValues.get<string>(key)
    }
    if (!id || generation !== this.generation) return null
    if (existing !== id || !this.channel) {
      this.channel?.stop()
      this.registration = { owner, id }
      this.channel = new DeviceChannel({
        origin: this.options.config.serverOrigin,
        fetch: this.options.fetch,
        token: this.options.token,
        deviceId: id,
        onEvent: (event) => this.leaseChanges.invalidate(event.type === 'fingerprintLease' ? event.fingerprintId : undefined),
        onDisconnect: () => this.leaseChanges.invalidate(),
        log: this.options.log,
      })
    }
    this.channel.start()
    return id
  }

  stop() {
    this.generation++
    this.waiting = undefined
    const channel = this.channel
    this.channel = undefined
    this.registration = undefined
    channel?.stop()
    this.leaseChanges.invalidate()
  }
}

/** Splits an SSE byte stream into `{ event, data }` blocks. */
async function* readServerEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: string }> {
  const decoder = new TextDecoder()
  const reader = body.getReader()
  let buffer = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
      for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
        const block = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        let event = 'message'
        const data: string[] = []
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim()
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
        }
        if (data.length) yield { event, data: data.join('\n') }
      }
    }
  } finally {
    reader.releaseLock()
  }
}

/**
 * 租约事件通道通过设备会话鉴权；断开后退避重连，登录失效后等待会话恢复。
 */
class DeviceChannel {
  private controller: AbortController | undefined
  private running = false
  connected = false
  constructor(
    private readonly options: {
      origin: string
      fetch: FetchLike
      token: () => Promise<string>
      deviceId: string
      onEvent: (event: DeviceEvent) => void
      onDisconnect?: () => void
      log: (level: 'info' | 'warn', event: string, detail?: string) => void
    }
  ) {}
  start() {
    if (this.running) return
    this.running = true
    void this.loop()
  }
  stop() {
    this.running = false
    this.controller?.abort()
  }
  private async loop() {
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref())
    let delay = 1_000
    while (this.running) {
      try {
        this.controller = new AbortController()
        const response = await this.options.fetch(new URL(deviceEventsPath(this.options.deviceId), this.options.origin).href, {
          headers: { authorization: `Bearer ${await this.options.token()}`, accept: 'text/event-stream' },
          signal: this.controller.signal,
        })
        if (!response.ok || !response.body) throw new RequestError(`设备通道 HTTP ${response.status}`, response.status)
        for await (const message of readServerEvents(response.body)) {
          const parsed = deviceEventSchema.safeParse(JSON.parse(message.data))
          if (!parsed.success) continue
          if (parsed.data.type === 'ready') {
            this.connected = true
            delay = 1_000
          }
          this.options.onEvent(parsed.data)
        }
      } catch (error) {
        if (error instanceof RequestError && error.status === 401) {
          if (this.running) this.options.log('info', 'device_channel.signed_out')
          this.running = false
          return
        }
        if (this.running) this.options.log('warn', 'device_channel.disconnected', error instanceof Error ? error.message : String(error))
      } finally {
        if (this.connected) {
          this.connected = false
          this.options.onDisconnect?.()
        }
      }
      if (!this.running) return
      await sleep(delay)
      delay = Math.min(30_000, delay * 2)
    }
  }
}
