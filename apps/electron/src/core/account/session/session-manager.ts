import { randomBytes, randomUUID } from 'node:crypto'
import { RequestError, type DeviceIdentity } from '@solipaw/contracts'

export interface SessionCredential {
  origin: string
  owner: string
  sessionId: string
  token: string
  nextToken?: string
  enrolling: boolean
}
/** 短期访问 JWT 只在 core 内存中保存；重启后用设备凭证续期取得新的。 */
export interface AccessSession {
  token: string
  owner: string
  sessionId: string
  expiresAt: number
}
export interface IssuedSession {
  accessToken: string
  expiresAt: number
  owner: string
  sessionId: string
}
/** `@solipaw/api` 的 session 过程；失败时抛出带 HTTP 状态的 RequestError（网络错误为 0）。 */
export interface SessionServer {
  enroll(accessToken: string, token: string, device: DeviceIdentity): Promise<IssuedSession>
  refresh(token: string, nextToken: string, device: DeviceIdentity): Promise<IssuedSession>
  revoke(token: string): Promise<void>
}
interface SessionPorts {
  origin: string
  readAccess(): Promise<AccessSession | null>
  writeAccess(access: AccessSession): Promise<void>
  clearAccess(): Promise<void>
  readCredential(): Promise<SessionCredential | null>
  writeCredential(value: SessionCredential | null): Promise<void>
  server: SessionServer
  device(): Promise<DeviceIdentity>
  expired(): void
  now?: () => number
}
const margin = 5 * 60_000
const retryDelay = 30_000
const unauthorized = () => new RequestError('登录已过期，请重新登录。', 401)
const credentialToken = (id: string = randomUUID()) =>
  `${id}.${randomBytes(32).toString('base64url')}`

/**
 * 续期、凭证轮换与退出的唯一持有者，从旧桌面主进程移到 core：
 * 轮换前先持久化下一枚凭证；只有服务端确认凭证失效（401）才清理并要求重新登录。不重放业务请求。
 */
export class SessionManager {
  private pending?: Promise<void>
  private ending?: Promise<void>
  private timer?: ReturnType<typeof setTimeout>
  private generation = 0
  private disposed = false
  private renewAt = 0
  private identity = ''
  constructor(private readonly ports: SessionPorts) {}
  externalLoginGeneration() {
    return this.generation
  }
  private now() {
    return this.ports.now?.() ?? Date.now()
  }
  /** 密码登录：用登录返回的访问 JWT 注册设备凭证。 */
  login(access: AccessSession): Promise<void> {
    return this.install(this.generation, null, async (generation) => {
      const credential: SessionCredential = {
        origin: this.ports.origin, owner: access.owner, sessionId: access.sessionId,
        token: credentialToken(), enrolling: true,
      }
      await this.ports.writeCredential(credential)
      this.checkGeneration(generation)
      const issued = await this.ports.server.enroll(access.token, credential.token, await this.ports.device())
      this.checkGeneration(generation)
      if (issued.owner !== access.owner) throw new RequestError('登录账号不匹配', 502)
      await this.ports.writeCredential({ ...credential, sessionId: issued.sessionId, enrolling: false })
      return issued
    })
  }
  /** Google 等外部登录已在服务端注册了设备凭证，这里只安装会话。 */
  acceptExternalLogin(access: AccessSession, credential: SessionCredential, generation: number, before: AccessSession | null): Promise<void> {
    return this.install(generation, before, async (current) => {
      if (credential.origin !== this.ports.origin || access.owner !== credential.owner || access.sessionId !== credential.sessionId)
        throw new RequestError('登录状态已改变', 0)
      await this.ports.writeCredential(credential)
      this.checkGeneration(current)
      return { accessToken: access.token, expiresAt: access.expiresAt, owner: access.owner, sessionId: access.sessionId }
    })
  }
  private install(generation: number, before: AccessSession | null, run: (generation: number) => Promise<IssuedSession>) {
    const previous = this.pending
    const operation = (async () => {
      await previous?.catch(() => undefined)
      this.checkGeneration(generation)
      await this.assertAccessOwner(before, generation)
      if (this.disposed || this.ending) throw new RequestError('登录状态已改变', 0)
      const issued = await run(generation)
      if (issued.expiresAt <= this.now()) throw new RequestError('登录响应格式异常', 502)
      await this.assertAccessOwner(before, generation)
      await this.ports.writeAccess({ token: issued.accessToken, owner: issued.owner, sessionId: issued.sessionId, expiresAt: issued.expiresAt })
      this.checkGeneration(generation)
      this.identity = `${issued.owner}/${issued.sessionId}`
      this.scheduleExpiry(issued.expiresAt)
    })()
    this.pending = operation
    void operation.finally(() => { if (this.pending === operation) this.pending = undefined }).catch(() => undefined)
    return operation
  }
  private schedule(delay: number) {
    clearTimeout(this.timer)
    if (this.disposed) return
    this.timer = setTimeout(() => { void this.ensure().catch(() => undefined) }, Math.max(1000, delay))
    this.timer.unref?.()
  }
  private scheduleExpiry(expiresAt: number) {
    const remaining = expiresAt - this.now()
    this.renewAt = expiresAt - Math.min(margin, remaining / 10)
    this.schedule(this.renewAt - this.now())
  }
  /** 业务请求、定时器、唤醒与启动共用一个续期 Promise。 */
  ensure(): Promise<void> {
    if (this.disposed) return Promise.reject(new RequestError('客户端正在退出', 0))
    if (this.ending) return Promise.reject(new RequestError('正在退出登录', 0))
    if (this.pending) return this.pending
    const generation = this.generation
    const operation = this.ports
      .readAccess()
      .then(async (before) => {
        try {
          await this.renew(generation)
        } catch (error) {
          await this.assertAccessOwner(before, generation)
          if (error instanceof RequestError && error.status === 401) {
            clearTimeout(this.timer)
            this.identity = ''
            this.renewAt = 0
            await this.ports.writeCredential(null)
            await this.ports.clearAccess()
            this.ports.expired()
          } else this.schedule(retryDelay)
          throw error
        }
      })
      .finally(() => { if (this.pending === operation) this.pending = undefined })
    this.pending = operation
    return operation
  }
  private async renew(generation: number): Promise<void> {
    const access = await this.ports.readAccess()
    const identity = access ? `${access.owner}/${access.sessionId}` : ''
    if (identity && this.identity === identity && this.renewAt > this.now()) return
    let saved = await this.ports.readCredential()
    if (saved && saved.origin !== this.ports.origin) {
      saved = null
      await this.ports.writeCredential(null)
    }
    // 注册响应丢失且访问 JWT 已随进程退出：凭证无法再完成注册，需要重新登录。
    if (saved?.enrolling && !access) {
      saved = null
      await this.ports.writeCredential(null)
    }
    if (!saved) throw unauthorized()
    if (saved.enrolling) {
      const issued = await this.ports.server.enroll(access!.token, saved.token, await this.ports.device())
      return this.adopt(generation, access, { ...saved, sessionId: issued.sessionId, enrolling: false }, issued)
    }
    if (!saved.nextToken) {
      saved = { ...saved, nextToken: credentialToken(saved.token.split('.')[0]) }
      // 先写入轮换意图再发请求；响应丢失后重启会重试同一次轮换。
      await this.ports.writeCredential(saved)
    }
    const issued = await this.ports.server.refresh(saved.token, saved.nextToken!, await this.ports.device())
    return this.adopt(generation, access, { ...saved, token: saved.nextToken!, nextToken: undefined, enrolling: false }, issued)
  }
  private async adopt(generation: number, before: AccessSession | null, credential: SessionCredential, issued: IssuedSession) {
    this.checkGeneration(generation)
    await this.assertAccessOwner(before, generation)
    if (issued.owner !== credential.owner || issued.sessionId !== credential.sessionId)
      throw new RequestError('续期账号不匹配', 502)
    if (issued.expiresAt <= this.now()) throw new RequestError('续期响应格式异常', 502)
    await this.ports.writeCredential(credential)
    this.checkGeneration(generation)
    await this.assertAccessOwner(before, generation)
    await this.ports.writeAccess({ token: issued.accessToken, expiresAt: issued.expiresAt, owner: issued.owner, sessionId: issued.sessionId })
    this.identity = `${issued.owner}/${issued.sessionId}`
    this.scheduleExpiry(issued.expiresAt)
  }
  private checkGeneration(generation: number) {
    if (generation !== this.generation) throw new RequestError('登录状态已改变', 0)
  }
  private async assertAccessOwner(before: AccessSession | null, generation: number) {
    const after = await this.ports.readAccess()
    this.checkGeneration(generation)
    if (after && (after.owner !== before?.owner || after.sessionId !== before?.sessionId))
      throw new RequestError('登录账号已改变', 0)
  }
  /** 显式退出：阻止新续期，等进行中的续期结束，再撤销设备凭证（同时删除服务端会话）并清理本地。 */
  end(): Promise<void> {
    if (this.ending) return this.ending
    this.generation++
    clearTimeout(this.timer)
    this.ending = (async () => {
      await this.pending?.catch(() => undefined)
      const saved = await this.ports.readCredential()
      if (saved?.origin === this.ports.origin && !saved.enrolling) {
        try {
          await this.ports.server.revoke(saved.token)
        } catch (error) {
          if (!(error instanceof RequestError && error.status === 401)) throw error
        }
      }
      await this.ports.writeCredential(null)
      await this.ports.clearAccess()
      this.identity = ''
      this.renewAt = 0
    })().finally(() => { this.ending = undefined })
    return this.ending
  }
  wake() {
    void this.ensure().catch(() => undefined)
  }
  dispose() {
    this.disposed = true
    this.generation++
    clearTimeout(this.timer)
  }
}
