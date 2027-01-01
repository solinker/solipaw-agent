import { parseDesktopCallback, RequestError, type GoogleAuthState } from '@solipaw/contracts'
import type { AccountState, AccountUser } from '@solipaw/api/desktop'
import { DesktopLoginController, type DesktopLoginProgress } from './session/desktop-login'
import { DesktopLoginStore } from './session/desktop-login-store'
import { DeviceIdentityStore } from './session/device-identity'
import { SessionManager, type AccessSession, type SessionServer } from './session/session-manager'
import { SessionStore } from './session/session-store'
import { createRestClient, createServerClient, serverCall, type FetchLike, type ServerClient } from '../sync/server-client'

/** 页面只在 Google 登录的等待里关心登录进度；邮箱注册与网页交接的等待不显示为 Google。 */
function googleState(progress: DesktopLoginProgress): GoogleAuthState {
  if (progress.status === 'waiting' && progress.kind === 'google') return { status: 'waiting', expiresAt: progress.expiresAt }
  if (progress.status === 'error' && progress.kind === 'google') return { status: 'error', message: progress.message }
  return { status: 'idle' }
}

export class AccountError extends Error {
  constructor(message: string, readonly reason: 'unavailable' | 'busy') {
    super(message)
  }
}

/** Core 持有设备凭证和短期访问令牌。工作台仅能读取公开的账号信息。 */
export class AccountService {
  readonly server: ServerClient
  private access: AccessSession | null = null
  private user: AccountUser | null = null
  private status: 'checking' | 'signedOut' | 'signedIn' | 'unavailable' = 'checking'
  private message = ''
  private readonly session: SessionManager
  private readonly desktopLogin: DesktopLoginController
  private readonly onSession?: (session: { token: string; expiresAt: number } | null) => void
  constructor(options: {
    origin: string
    dataDirectory: string
    fetch: FetchLike
    openExternal(url: string): void
    log(level: 'info' | 'warn' | 'error', event: string, detail?: string): void
    /** 登录或会话续期后由 Core 按需启动云端业务。 */
    onSession?(session: { token: string; expiresAt: number } | null): void
    onOwnerChange?(owner: string | null): void
    device?: DeviceIdentityStore
  }) {
    this.server = createServerClient(options.origin, options.fetch)
    this.onSession = options.onSession
    const rest = createRestClient(options.origin, options.fetch)
    const credentials = new SessionStore(options.dataDirectory)
    const device = options.device ?? new DeviceIdentityStore(options.dataDirectory)
    const sessionServer: SessionServer = {
      enroll: (token, credential, identity) =>
        serverCall(() => this.server.session.enroll({ token: credential, device: identity }, { context: { token } })),
      refresh: (token, nextToken, identity) => serverCall(() => this.server.session.refresh({ token, nextToken, device: identity })),
      revoke: async (token) => { await serverCall(() => this.server.session.revoke({ token })) },
    }
    this.session = new SessionManager({
      origin: options.origin,
      readAccess: async () => this.access,
      writeAccess: async (access) => {
        this.access = access
        options.onOwnerChange?.(access.owner)
        this.status = 'signedIn'
        options.onSession?.({ token: access.token, expiresAt: access.expiresAt })
      },
      clearAccess: async () => {
        this.access = null
        options.onOwnerChange?.(null)
        this.user = null
        this.status = 'signedOut'
        options.onSession?.(null)
      },
      readCredential: () => credentials.read(),
      writeCredential: (value) => credentials.write(value),
      server: sessionServer,
      device: () => device.read(),
      expired: () => {
        this.status = 'signedOut'
        options.log('info', 'session.expired')
      },
    })
    const desktopStore = new DesktopLoginStore(options.dataDirectory)
    this.desktopLogin = new DesktopLoginController({
      origin: options.origin,
      read: () => desktopStore.read(),
      write: (value) => desktopStore.write(value),
      readAccess: async () => this.access,
      request: (pathname, body) => rest(pathname, body),
      open: async (url) => options.openExternal(url),
      generation: () => this.session.externalLoginGeneration(),
      accept: (access, credential, generation, before) => this.session.acceptExternalLogin(access, credential, generation, before),
      device: () => device.read(),
    })
  }
  /** 启动时用已保存的设备凭证恢复登录。 */
  async restore() {
    await this.refreshState()
  }
  private async refreshState() {
    try {
      await this.session.ensure()
      this.status = 'signedIn'
      this.message = ''
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) this.status = 'signedOut'
      else {
        this.status = this.access ? 'signedIn' : 'unavailable'
        this.message = error instanceof Error ? error.message : '服务器暂时无法连接'
      }
    }
  }
  /** 业务请求使用：等待同一个续期 Promise 后返回当前访问 JWT。 */
  async accessToken(): Promise<string> {
    await this.session.ensure()
    if (!this.access) throw new RequestError('登录已过期，请重新登录。', 401)
    return this.access.token
  }
  async state(): Promise<AccountState> {
    if (this.status === 'checking' || this.status === 'unavailable') await this.refreshState()
    if (this.status === 'signedIn') {
      if (!this.user) {
        try {
          const token = await this.accessToken()
          this.user = await serverCall(() => this.server.session.me(undefined, { context: { token } }))
        } catch (error) {
          // The server ended this session (password changed or reset, signed out elsewhere): sign out here too.
          // Re-reading the state instead would ask again with the same still-unexpired token, without end.
          if (error instanceof RequestError && error.status === 401) {
            await this.session.end().catch(() => this.onSession?.(null))
            this.status = 'signedOut'
            return this.state()
          }
        }
      }
      return { status: 'signedIn', user: this.user }
    }
    if (this.status === 'unavailable') return { status: 'unavailable', message: this.message || '服务器暂时无法连接' }
    // 桌面端发起的邮箱注册或 Google 登录在浏览器里完成后、或网页交来的会话：在这里兑换成设备会话。
    const progress = await this.desktopLogin.advance().catch((): DesktopLoginProgress => ({ status: 'idle' }))
    if (progress.status === 'complete') {
      this.status = 'signedIn'
      return this.state()
    }
    return { status: 'signedOut', google: googleState(progress) }
  }
  /** 退出时撤销进行中的授权与已保存的设备会话。 */
  async signOut() {
    await this.desktopLogin.cancel().catch(() => undefined)
    await this.session.end()
    this.status = 'signedOut'
    this.user = null
  }
  requestEmailCode(input: { email: string; purpose: 'login' | 'register' }) {
    return this.desktopLogin.requestEmailCode(input)
  }
  verifyEmailCode(code: string) {
    return this.desktopLogin.verifyEmailCode(code)
  }
  githubStart() {
    return this.desktopLogin.startOAuth('github')
  }
  async loginProgress() {
    if (this.access) return 'complete' as const
    const progress = await this.desktopLogin.advance()
    return this.access ? 'complete' as const : progress.status
  }
  cancelLogin() {
    return this.desktopLogin.cancel()
  }
  async googleStart(): Promise<AccountState> {
    if (this.access) throw new AccountError('已登录，请先退出当前账号', 'busy')
    await this.desktopLogin.startOAuth('google')
    return this.state()
  }
  /** 桌面端发起邮箱注册：返回随注册请求提交的 challenge，邮箱验证后会话直接发给这台设备。 */
  async emailRegistrationStart(): Promise<{ challenge: string }> {
    if (this.access) throw new AccountError('已登录，请先退出当前账号', 'busy')
    return { challenge: await this.desktopLogin.startRegistration() }
  }
  async googleCancel(): Promise<AccountState> {
    await this.desktopLogin.cancel()
    return this.state()
  }
  /** 当前登录账号；浏览器资料按账号分开保存。 */
  async owner(): Promise<string | null> {
    if (this.status === 'checking' || this.status === 'unavailable') await this.refreshState()
    return this.access?.owner ?? null
  }
  /** main 转来的 solipaw://auth/ready（浏览器里的步骤已完成，去兑换）与 solipaw://auth/handoff（网页交来的登录）。 */
  receiveDesktopCallback(url: string) {
    const callback = parseDesktopCallback(url)
    if (!callback) return false
    if (callback.kind === 'ready') void this.state().catch(() => undefined)
    else void this.desktopLogin.receiveHandoff(callback.id, callback.code).catch(() => undefined)
    return true
  }
  wake() {
    if (this.status === 'unavailable' || this.status === 'signedIn') this.session.wake()
  }
  dispose() {
    this.session.dispose()
  }
}
