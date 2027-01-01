import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { RequestError, type DeviceIdentity } from '@solipaw/contracts'
import type { AccessSession, SessionCredential } from './session-manager'
import type { DesktopLoginIntent } from './desktop-login-store'

interface Ports {
  origin: string
  read(): Promise<DesktopLoginIntent | null>
  write(value: DesktopLoginIntent | null): Promise<void>
  readAccess(): Promise<AccessSession | null>
  request(path: string, body: unknown): Promise<Record<string, unknown>>
  open(url: string): Promise<void>
  generation(): number
  accept(access: AccessSession, credential: SessionCredential, generation: number, before: AccessSession | null): Promise<void>
  device(): Promise<DeviceIdentity>
  now?(): number
}
type Kind = DesktopLoginIntent['kind']
export type DesktopLoginProgress =
  | { status: 'idle' }
  | { status: 'waiting'; kind: Kind; expiresAt: number }
  | { status: 'complete' }
  | { status: 'error'; kind: Kind; message: string }

const DAY = 24 * 60 * 60_000
const HANDOFF = 120_000
/** 注册请求还在途中时，服务器暂时查不到这次登录，不算失效。 */
const REGISTRATION_GRACE = 120_000
const secret = () => randomBytes(32).toString('base64url')
const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')
const identity = (access: AccessSession | null) => (access ? access.owner + '/' + access.sessionId : '')
const GOOGLE_FAILED = 'Google 登录已失效或服务暂时不可用，请重试。'

/**
 * 桌面端自己持有 verifier 的登录：桌面端发起的邮箱注册与 Google 登录在浏览器里完成之后，以及已登录的网页把会话
 * 交给桌面端。服务器只在条件满足后把会话发给出示 verifier 的这一台设备；`solipaw://` 链接里没有任何会话或密钥，
 * 只用来唤起窗口（`ready`）或带一次性认领码（`handoff`）。
 */
export class DesktopLoginController {
  private queue: Promise<unknown> = Promise.resolve()
  /** 最近一次 Google 登录的失败，页面据此停止等待；开始新登录或取消时清除。 */
  private failure?: Extract<DesktopLoginProgress, { status: 'error' }>
  constructor(private readonly ports: Ports) {}
  private now() {
    return this.ports.now?.() ?? Date.now()
  }
  /** 操作逐个执行：并发的轮询、回调与取消不会交错。 */
  private run<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation, operation)
    this.queue = next.catch(() => undefined)
    return next
  }
  private async begin(kind: Kind, extra: Partial<DesktopLoginIntent> & { expiresAt: number }): Promise<{ intent: DesktopLoginIntent; challenge: string }> {
    this.failure = undefined
    await this.discard()
    const verifier = secret()
    const intent: DesktopLoginIntent = {
      kind, origin: this.ports.origin, verifier, deviceToken: randomUUID() + '.' + secret(), createdAt: this.now(), ...extra,
    }
    return { intent, challenge: challengeOf(verifier) }
  }
  /** 注册前调用：保存新的 verifier，返回要随注册请求提交的 challenge。 */
  startRegistration(): Promise<string> {
    return this.run(async () => {
      if (await this.ports.readAccess()) throw new Error('请先退出当前账号再注册')
      const { intent, challenge } = await this.begin('registration', { expiresAt: this.now() + DAY })
      await this.ports.write(intent)
      return challenge
    })
  }
  startOAuth(kind: 'google' | 'github') {
    return this.run(async () => {
      if (await this.ports.readAccess()) throw new Error('请先退出当前账号再登录')
      const { intent, challenge } = await this.begin(kind, { expiresAt: this.now() })
      const started = z.object({ authorizeURL: z.string().url(), expiresAt: z.number() }).parse(
        await this.ports.request('/api/account/' + kind + '/start', { desktopChallenge: challenge })
      )
      const url = new URL(started.authorizeURL)
      if (url.origin !== this.ports.origin || url.pathname !== '/api/account/' + kind + '/authorize' || url.username || url.password)
        throw new Error('登录地址无效')
      await this.ports.write({ ...intent, expiresAt: started.expiresAt })
      await this.ports.open(url.href)
      return { expiresAt: started.expiresAt }
    })
  }
  requestEmailCode(input: { email: string; purpose: 'login' | 'register' }) {
    return this.run(async () => {
      if (await this.ports.readAccess()) throw new Error('请先退出当前账号再登录')
      const { intent, challenge } = await this.begin('email', { expiresAt: this.now() })
      const started = z.strictObject({ expiresAt: z.number().int() }).parse(
        await this.ports.request('/api/account/email-code/request', { ...input, desktopChallenge: challenge }))
      await this.ports.write({ ...intent, expiresAt: started.expiresAt })
      return started
    })
  }
  verifyEmailCode(code: string) {
    return this.run(async () => {
      const intent = await this.ports.read()
      if (!intent || intent.kind !== 'email' || intent.origin !== this.ports.origin || intent.expiresAt <= this.now())
        throw new Error('验证码已失效，请重新发送。')
      const verified = z.strictObject({ verificationPath: z.string().nullable() }).parse(
        await this.ports.request('/api/account/email-code/verify', { code, verifier: intent.verifier }))
      if (verified.verificationPath) {
        const url = new URL(verified.verificationPath, this.ports.origin)
        if (url.origin !== this.ports.origin || url.pathname !== '/auth/desktop/verify' || url.username || url.password)
          throw new Error('登录地址无效')
        await this.ports.open(url.href)
      }
      return (await this.step()).status
    })
  }
  /** 浏览器唤起的 `solipaw://auth/handoff`：已登录时忽略，否则认领并让浏览器批准。 */
  receiveHandoff(id: string, code: string): Promise<DesktopLoginProgress> {
    return this.run(async () => {
      if (await this.ports.readAccess()) return { status: 'idle' }
      const { intent } = await this.begin('handoff', { expiresAt: this.now() + HANDOFF, handoffId: id, handoffCode: code, claimed: false })
      await this.ports.write(intent)
      return this.step()
    })
  }
  /** 页面轮询账号状态时推进一步：认领、等待或兑换会话。 */
  advance(): Promise<DesktopLoginProgress> {
    return this.run(() => this.step())
  }
  cancel(): Promise<void> {
    return this.run(async () => {
      this.failure = undefined
      await this.discard()
    })
  }
  private async discard() {
    const intent = await this.ports.read()
    if (intent)
      await this.ports.request('/api/account/desktop-login/cancel', { verifier: intent.verifier }).catch(() => undefined)
    await this.ports.write(null)
  }
  private async drop(intent: DesktopLoginIntent, reason?: string): Promise<DesktopLoginProgress> {
    await this.ports.write(null)
    if (reason && (intent.kind === 'google' || intent.kind === 'github' || intent.kind === 'email'))
      this.failure = { status: 'error', kind: intent.kind, message: intent.kind === 'google' ? reason : '登录已失效，请重新开始。' }
    return this.failure ?? { status: 'idle' }
  }
  private async step(): Promise<DesktopLoginProgress> {
    const intent = await this.ports.read()
    if (!intent) return this.failure ?? { status: 'idle' }
    if (intent.origin !== this.ports.origin || intent.expiresAt <= this.now() || (await this.ports.readAccess()))
      return this.drop(intent, GOOGLE_FAILED)
    return intent.kind === 'handoff' && !intent.claimed ? this.claim(intent) : this.complete(intent)
  }
  private async claim(intent: DesktopLoginIntent): Promise<DesktopLoginProgress> {
    try {
      const result = z.object({ approveURL: z.string().url(), expiresAt: z.number() }).parse(
        await this.ports.request('/api/account/desktop-login/claim', {
          id: intent.handoffId, code: intent.handoffCode, challenge: challengeOf(intent.verifier),
        })
      )
      const url = new URL(result.approveURL)
      if (url.origin !== this.ports.origin || url.pathname !== '/api/account/desktop-login/approve' || url.username || url.password)
        throw new Error('桌面端登录地址无效')
      await this.ports.open(url.href)
      await this.ports.write({ ...intent, claimed: true, expiresAt: result.expiresAt })
      return { status: 'waiting', kind: 'handoff', expiresAt: result.expiresAt }
    } catch {
      return this.drop(intent)
    }
  }
  private async complete(intent: DesktopLoginIntent): Promise<DesktopLoginProgress> {
    const waiting: DesktopLoginProgress = { status: 'waiting', kind: intent.kind, expiresAt: intent.expiresAt }
    const generation = this.ports.generation(), before = await this.ports.readAccess()
    let result: Record<string, unknown>
    try {
      result = await this.ports.request('/api/account/desktop-login/complete', {
        verifier: intent.verifier, deviceToken: intent.deviceToken, device: await this.ports.device(),
      })
    } catch (error) {
      const status = error instanceof RequestError ? error.status : 0
      if (status === 410 && intent.kind === 'registration' && this.now() - intent.createdAt < REGISTRATION_GRACE) return waiting
      // 服务器明确拒绝（失效、格式错误）才丢弃；网络错误与限流保留意图，稍后再试。
      if (status >= 400 && status < 500 && status !== 408 && status !== 429) return this.drop(intent, GOOGLE_FAILED)
      return waiting
    }
    if (result.status !== 'complete') return waiting
    const session = z.object({
      accessToken: z.string().min(1), expiresAt: z.number(), owner: z.string().min(1), sessionId: z.string().min(1),
    }).parse(result)
    if (identity(await this.ports.readAccess()) !== identity(before)) return waiting
    await this.ports.accept(
      { token: session.accessToken, expiresAt: session.expiresAt, owner: session.owner, sessionId: session.sessionId },
      { origin: this.ports.origin, owner: session.owner, sessionId: session.sessionId, token: intent.deviceToken, enrolling: false },
      generation, before
    )
    await this.ports.write(null)
    return { status: 'complete' }
  }
}
