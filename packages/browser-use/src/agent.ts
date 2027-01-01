import type { AgentPlugin } from '@solipaw/agent-core'
import type { BrowserToolHost } from './actions.js'
import { browserBudget } from './context/budget.js'
import { browserManifest, BrowserUseSession, type BrowserUseOptions } from './plugin.js'

/** The host owns page selection, grants and handoff. Opening is the first resource request. */
export interface BrowserAgentHost<Progress> extends BrowserUseOptions {
  connect(signal: AbortSignal, publish: (event: Progress) => void): Promise<BrowserToolHost>
  ready(): Promise<void>
  beforeRequest(remaining?: number): void
  current(): boolean
  extendedBudget(): boolean
  unverified(stale?: boolean): Error
  release(): void | Promise<void>
}

/** One instance per turn. Workflows and external clients can use the same bound extension. */
export class BrowserAgentPlugin<Progress> implements AgentPlugin<Progress> {
  readonly id = browserManifest.id
  private readonly session: BrowserUseSession
  private readonly lifetime = new AbortController()
  private connecting?: Promise<BrowserToolHost>
  private active = false
  private closing?: Promise<void>

  constructor(private readonly host: BrowserAgentHost<Progress>) {
    this.session = new BrowserUseSession(host)
  }

  get opened() { return this.active && !this.closing }
  get observed() { return this.session.observed }
  get pagesObserved() { return this.session.pagesObserved }
  get feedback() { return this.session.feedback }
  get entryInstructions() { return this.session.entryInstructions }
  get requiresVerification() { return this.session.requiresVerification }
  get extendedBudget() { return this.host.extendedBudget() }
  get checkpoint() {
    const { outcome, observations, actions, blocked, uncertain, unchanged } = this.session.checkpoint
    return { outcome, observations, actions, blocked, uncertain, unchanged }
  }

  entryTools() { return this.session.entryTools() }
  instructions(remaining: number) { return this.session.instructions(remaining) }
  available(name: string) { return this.session.available(name) }
  invalidate() { this.session.invalidate() }

  compact<T>(messages: T[], contextWindow: number, maxOutput: number, remaining: number) {
    return this.session.compact(messages, browserBudget(contextWindow, maxOutput, remaining))
  }

  async open(signal: AbortSignal, publish: (event: Progress) => void, capabilities = { vision: false }) {
    signal.throwIfAborted()
    if (this.connecting || this.closing) throw new Error('浏览器会话已关闭或已绑定页面。')
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    this.connecting = Promise.resolve().then(() => {
      lifetime.throwIfAborted()
      return this.host.connect(lifetime, publish)
    })
    const pageHost = await this.connecting
    lifetime.throwIfAborted()
    const extension = await this.session.activate(pageHost, capabilities)
    lifetime.throwIfAborted()
    this.active = true
    return extension
  }

  async beforeRequest(remaining?: number) {
    await this.host.ready()
    this.host.beforeRequest(remaining)
  }

  async beforeTool(name: string) {
    await this.host.ready()
    return this.opened && this.host.current() && this.available(name)
  }

  async verifyFinal() {
    // Recovery must withhold a text-only answer even if no page was acquired.
    if (this.opened) await this.host.ready()
    if (!this.opened || !this.observed || !this.host.current()) throw this.host.unverified()
    // Chat can spend a long time generating after a read. Fail closed if the observed scope changed.
    // Direct workflow/MCP calls already return the observation itself, without model deliberation.
    if (this.host.extended || this.host.readOnly) {
      const fresh = await this.session.fresh()
      if (!this.opened || !this.host.current()) throw this.host.unverified()
      if (!fresh) {
        this.session.expire()
        throw this.host.unverified(true)
      }
    }
  }

  close() {
    // Hold the host lock until in-flight actions and the borrowed MCP connection have drained.
    this.lifetime.abort()
    return this.closing ??= this.session.close().finally(async () => {
      if (!this.connecting) return
      // A rejected connection may still own a profile or a partially acquired page lock.
      await this.connecting.catch(() => undefined)
      await this.host.release()
    })
  }
}
