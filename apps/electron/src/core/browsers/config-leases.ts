import { FINGERPRINT_LEASE_HEARTBEAT_MS } from '@solipaw/api'
import { RequestError } from '@solipaw/contracts'
import { retryable, type ServerApi } from '../sync/server-api'

/** 服务器上的占用（`serverContract.fingerprintLeases`）；测试换成替身。 */
export interface ConfigLeasePort {
  acquire(id: string, deviceId: string): Promise<unknown>
  release(id: string, deviceId: string): Promise<unknown>
}

export const serverConfigLeases = (server: Pick<ServerApi, 'call'>): ConfigLeasePort => ({
  acquire: (id, deviceId) => server.call((client, options) => client.fingerprintLeases.acquire({ id, deviceId }, options)),
  release: (id, deviceId) => server.call((client, options) => client.fingerprintLeases.release({ id, deviceId }, options)),
})

type Entry = { count: number; deviceId: string; timer: ReturnType<typeof setInterval>; renewing?: Promise<void> }
type Log = (level: 'info' | 'warn' | 'error', event: string, detail?: string) => void

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const notFound = (error: unknown) => error instanceof RequestError && error.status === 404

/**
 * 配置同一时间只在一台电脑上打开。用配置自己的
 * 浏览器之前 `acquire`：向服务器申请占用，别的电脑占着时抛出服务器的提示，不启动；开着时每
 * `FINGERPRINT_LEASE_HEARTBEAT_MS` 续期一次；返回的函数在浏览器关掉时调用（`BrowserLaunch.onClosed`），这台电脑上最后一个
 * 用它的浏览器关掉时释放。本机有多个请求时共用同一个租约。
 *
 * 离线（服务器连不上、5xx、登录正在续期）时不打开：确认不了别的电脑没开着，
 * 就不冒同一个配置两处同时用的风险。已经开着的浏览器续期失败只记日志，不关掉。
 * 客户端崩溃没释放的占用靠服务器上的过期（`FINGERPRINT_LEASE_TTL_MS`）自动失效。
 */
/** 申请不到占用又不是被别人占着（离线、还没登记设备）时的提示。 */
export const CONFIG_LEASE_OFFLINE_MESSAGE = '无法连接服务器，未能确认此浏览器是否已在其他电脑上打开，请联网后重试'

export class ConfigLeases {
  private readonly entries = new Map<string, Entry>()
  private readonly pending = new Map<string, Promise<Entry>>()
  private readonly releasing = new Map<string, Promise<unknown>>()
  constructor(
    private readonly options: {
      port: ConfigLeasePort
      /** 这台电脑在服务器上的设备 id；`refresh` 时重新登记（设备在别处被删掉了）。还没登记过又离线时为 null。 */
      deviceId: (refresh?: boolean) => Promise<string | null>
      log?: Log
      heartbeatMs?: number
    }
  ) {}

  async acquire(id: string): Promise<() => void> {
    let entry = this.entries.get(id)
    if (entry) entry.count += 1
    else {
      let starting = this.pending.get(id)
      if (!starting) {
        starting = this.start(id).finally(() => this.pending.delete(id))
        this.pending.set(id, starting)
      }
      entry = await starting
      if (this.entries.get(id) === entry) entry.count += 1
      else {
        // 同时申请的另一个已经开完又关掉了：重新申请。
        return this.acquire(id)
      }
    }
    const held = entry
    let released = false
    return () => {
      if (released) return
      released = true
      held.count -= 1
      if (held.count <= 0 && this.entries.get(id) === held) this.drop(id, held)
    }
  }

  /** 退出、换账号前：释放还占着的，并等释放请求发完（最多 `timeoutMs`）。 */
  async releaseAll(timeoutMs = 3_000) {
    await Promise.allSettled([...this.pending.values()])
    for (const [id, entry] of this.entries) this.drop(id, entry)
    const all = Promise.allSettled(this.releasing.values())
    await Promise.race([all, new Promise((resolve) => setTimeout(resolve, timeoutMs).unref?.())])
  }

  private async start(id: string): Promise<Entry> {
    // 同一设备的旧释放请求不能落在新申请之后。不同配置互不等待。
    await this.releasing.get(id)
    let deviceId = await this.options.deviceId().catch(() => null)
    if (deviceId) {
      try {
        await this.options.port.acquire(id, deviceId)
      } catch (error) {
        if (notFound(error)) {
          // 设备在别的地方被删掉了：重新登记一次再申请；配置不存在时照样抛出。
          deviceId = await this.options.deviceId(true).catch(() => null)
          if (!deviceId) throw error
          await this.claimOrOffline(id, deviceId)
        } else if (retryable(error)) {
          this.options.log?.('warn', 'fingerprint_lease.offline', `${id}: ${message(error)}`)
          throw new Error(CONFIG_LEASE_OFFLINE_MESSAGE, { cause: error })
        } else throw error
      }
    } else {
      this.options.log?.('warn', 'fingerprint_lease.no_device', id)
      throw new Error(CONFIG_LEASE_OFFLINE_MESSAGE)
    }
    const timer = setInterval(() => {
      entry.renewing ??= this.renew(id, entry).finally(() => { delete entry.renewing })
    }, this.options.heartbeatMs ?? FINGERPRINT_LEASE_HEARTBEAT_MS)
    const entry: Entry = { count: 0, deviceId, timer }
    entry.timer.unref?.()
    this.entries.set(id, entry)
    return entry
  }

  private async claimOrOffline(id: string, deviceId: string) {
    try {
      await this.options.port.acquire(id, deviceId)
    } catch (error) {
      if (!retryable(error)) throw error
      this.options.log?.('warn', 'fingerprint_lease.offline', `${id}: ${message(error)}`)
      throw new Error(CONFIG_LEASE_OFFLINE_MESSAGE, { cause: error })
    }
  }

  private async renew(id: string, entry: Entry) {
    if (this.entries.get(id) !== entry) return
    try {
      await this.options.port.acquire(id, entry.deviceId)
    } catch (error) {
      if (!retryable(error)) this.options.log?.('warn', 'fingerprint_lease.renew_failed', `${id}: ${message(error)}`)
    }
  }

  private drop(id: string, entry: Entry) {
    clearInterval(entry.timer)
    this.entries.delete(id)
    const release = () => this.options.port.release(id, entry.deviceId)
    const request = (entry.renewing ? entry.renewing.then(release) : release())
      .catch((error: unknown) => this.options.log?.('warn', 'fingerprint_lease.release_failed', `${id}: ${message(error)}`))
      .finally(() => this.releasing.delete(id))
    this.releasing.set(id, request)
  }
}
