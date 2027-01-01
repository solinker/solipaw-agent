import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type ConnectOverCDPTransport } from 'playwright-core'
import { browserChildEnvironment, openBrowser } from '@solipaw/engine'
import { CHROMIUM_KERNEL, fingerprintDefaultLaunchArgs, fingerprintProfileSchema } from '@solipaw/contracts'
import type { FingerprintLauncher } from './fingerprint-launch'
import { builtinDataDir } from './browser-settings-store'
import {
  chatBrowserKey, chatConnectionSchema, type ChatBrowserChoices, type ChatBrowserSettings,
  type ChatBrowserTarget, type ChatConnection,
} from '@solipaw/api/desktop'
import type { KeyValueRepository, SecretRepository } from '../storage/repositories'
import { apiOrigin, providerProfiles, providerSocket } from './chat-providers'

type Target = ChatBrowserTarget | { kind: 'default'; thread: string }
export const targetKey = (target: Target) => target.kind === 'default' ? 'builtin:' + target.thread : chatBrowserKey(target)
type Local = ChatBrowserChoices['local'][number]
type Session = { context: BrowserContext; connectionId?: string; close(): Promise<void> }
const unavailable = () => new Error('浏览器连接已失效，请重新连接。')
const prefix = (scope: string) => 'chatBrowser:' + scope + ':'
const slot = (scope: string, item: ChatConnection) => [scope, item.id, item.provider, item.endpoint].join('/')

// The renderer can select only known browser IDs. Never accept executable paths or personal user data directories.
export function installedBrowsers(): Partial<Record<Local, string>> {
  const first = (...files: string[]) => files.find(file => existsSync(file))
  if (process.platform === 'darwin') {
    const app = (name: string) => first(...['/Applications', path.join(homedir(), 'Applications')]
      .map(root => path.join(root, name + '.app', 'Contents', 'MacOS', name)))
    return { chrome: app('Google Chrome'), edge: app('Microsoft Edge'), chromium: app('Chromium') }
  }
  if (process.platform === 'win32') {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    const app = (...parts: string[]) => first(...roots.flatMap(root => root ? [path.join(root, ...parts)] : []))
    return {
      chrome: app('Google', 'Chrome', 'Application', 'chrome.exe'),
      edge: app('Microsoft', 'Edge', 'Application', 'msedge.exe'),
      chromium: app('Chromium', 'Application', 'chrome.exe'),
    }
  }
  return {
    chrome: first('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'),
    edge: first('/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/opt/microsoft/msedge/msedge'),
    chromium: first('/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'),
  }
}

// Playwright follows redirects for URL connections. Node's WebSocket rejects redirects, keeping CDP on loopback.
async function attach(url: string, signal: AbortSignal) {
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(15_000)])
  const socket = new WebSocket(url)
  const transport: ConnectOverCDPTransport = {
    send: message => socket.send(JSON.stringify(message)),
    close: () => socket.close(),
  }
  const close = () => socket.close()
  lifetime.addEventListener('abort', close, { once: true })
  try {
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve()
      socket.onerror = () => reject(unavailable())
      socket.onclose = () => { reject(unavailable()); transport.onclose?.() }
      socket.onmessage = event => {
        try { transport.onmessage?.(JSON.parse(String(event.data))) } catch { close() }
      }
    })
    lifetime.throwIfAborted()
    return await chromium.connectOverCDP(transport, { noDefaults: true, timeout: 15_000 })
  } catch (error) {
    close()
    throw error
  } finally {
    lifetime.removeEventListener('abort', close)
  }
}

export class ChatBrowsers {
  private readonly sessions = new Map<string, Session>()
  private readonly opening = new Set<Promise<BrowserContext>>()
  private readonly connections = new Map<string, AbortController>()
  private lifetime = new AbortController()
  private blocked = false

  constructor(
    private readonly root: string,
    private readonly store: KeyValueRepository,
    private readonly secrets: SecretRepository,
    private readonly onActivity: (blocked: boolean) => void,
    private readonly launcher?: FingerprintLauncher,
  ) {}

  choices(scope: string): ChatBrowserChoices {
    const installed = installedBrowsers()
    return {
      local: (Object.keys(installed) as Local[]).filter(key => installed[key]),
      connections: this.store.entries<ChatConnection>(prefix(scope)).map(({ value }) => chatConnectionSchema.parse(value)),
    }
  }

  private saved(scope: string, id: string) {
    const result = chatConnectionSchema.safeParse(this.store.get(prefix(scope) + id))
    if (!result.success || result.data.id !== id) throw unavailable()
    return result.data
  }

  private resolve(scope: string, input: ChatBrowserSettings): ChatBrowserSettings {
    const endpoint = apiOrigin(input.endpoint)
    if (!input.id) return { ...input, endpoint }
    const saved = this.saved(scope, input.id)
    if (saved.provider !== input.provider || saved.endpoint !== endpoint) throw unavailable()
    if (!saved.hasKey || input.apiKey) return { ...input, endpoint }
    const apiKey = this.secrets.get(slot(scope, saved))
    if (!apiKey) throw unavailable()
    return { ...input, endpoint, apiKey }
  }

  private operation(abort: AbortSignal, id?: string) {
    if (!id) return AbortSignal.any([abort, this.lifetime.signal])
    const controller = this.connections.get(id) ?? new AbortController()
    this.connections.set(id, controller)
    return AbortSignal.any([abort, this.lifetime.signal, controller.signal])
  }

  profiles(scope: string, input: ChatBrowserSettings, page: number, signal: AbortSignal) {
    return providerProfiles(this.resolve(scope, input), page, this.operation(signal, input.id))
  }

  save(scope: string, input: ChatBrowserSettings) {
    const { id, provider, endpoint, apiKey } = this.resolve(scope, input)
    const previous = this.choices(scope).connections.find(item => item.provider === provider && item.endpoint === endpoint)
    if (previous && !id) throw new Error('此服务已保存，请选择已有连接。')
    const saved = { id: id ?? randomUUID(), provider, endpoint, name: input.name, hasKey: !!apiKey }
    this.store.transaction(() => {
      if (input.apiKey) this.secrets.put(slot(scope, saved), input.apiKey)
      this.store.set(prefix(scope) + saved.id, saved)
    })
    if (id && input.apiKey) void this.disconnect(id)
    return saved
  }

  async remove(scope: string, id: string) {
    const saved = this.saved(scope, id)
    this.store.transaction(() => {
      this.secrets.remove(slot(scope, saved))
      this.store.remove(prefix(scope) + id)
    })
    await this.disconnect(id)
  }

  private async disconnect(id?: string) {
    if (id) {
      this.connections.get(id)?.abort()
      this.connections.delete(id)
    } else this.connections.clear()
    await Promise.all(Array.from(this.sessions, async ([key, session]) => {
      if (id && session.connectionId !== id) return
      this.sessions.delete(key)
      await session.close().catch(() => undefined)
    }))
    this.onActivity(this.blocked)
  }

  activeCount() {
    return Array.from(this.sessions.values()).filter(session => !session.connectionId).length + this.opening.size
  }
  restrictForUpdate(blocked: boolean) { this.blocked = blocked }

  async reset() {
    this.lifetime.abort()
    this.lifetime = new AbortController()
    await Promise.allSettled([...this.opening, this.disconnect()])
  }

  current(scope: string, target: Target) {
    return this.sessions.get(scope + ':' + targetKey(target))?.context
  }

  // BrowserTasks serializes acquisition and controls one selected tab. Keep its Page identity across turns.
  async open(scope: string, target: Target, abort: AbortSignal) {
    abort.throwIfAborted()
    const existing = this.current(scope, target)
    if (existing) return existing
    if (this.blocked) throw unavailable()
    const key = scope + ':' + targetKey(target)
    const signal = this.operation(abort, target.kind === 'connection' ? target.connectionId : undefined)
    const opening = this.start(scope, target, signal).then(async session => {
      if (signal.aborted) {
        await session.close()
        throw unavailable()
      }
      this.sessions.set(key, session)
      session.context.once('close', () => {
        if (this.sessions.get(key) === session) this.sessions.delete(key)
        this.onActivity(this.blocked)
      })
      return session.context
    })
    this.opening.add(opening)
    this.onActivity(this.blocked)
    try {
      return await opening
    } finally {
      this.opening.delete(opening)
      this.onActivity(this.blocked)
    }
  }

  private async start(scope: string, target: Target, signal: AbortSignal): Promise<Session> {
    if (target.kind === 'default') {
      // A default chat has its own stable local identity, never an arbitrary saved account or user profile.
      if (!this.launcher) throw unavailable()
      const seed = createHash('sha256').update(scope + ':' + target.thread).digest('hex')
      const profile = fingerprintProfileSchema.parse({
        id: target.thread, name: '默认配置', revision: 1, kernel: CHROMIUM_KERNEL,
        config: { seed }, launchArgs: fingerprintDefaultLaunchArgs, sync: [],
      })
      const launch = await this.launcher.resolve(scope, profile)
      if (signal.aborted) {
        launch.onClosed?.()
        throw unavailable()
      }
      return openBrowser({ ...launch, userDataDir: builtinDataDir(this.root, scope, profile.id, seed) })
    }
    if (target.kind === 'local') {
      const executablePath = installedBrowsers()[target.browser]
      if (!executablePath) throw unavailable()
      const context = await chromium.launchPersistentContext(path.join(this.root, scope, target.browser), {
        executablePath, env: browserChildEnvironment(), viewport: null, headless: false, chromiumSandbox: true, timeout: 30_000,
      })
      return { context, close: () => context.close() }
    }
    const connection = this.saved(scope, target.connectionId)
    const settings = this.resolve(scope, { id: connection.id, provider: connection.provider, endpoint: connection.endpoint })
    const socket = await providerSocket(settings, target.profile.id, signal)
    signal.throwIfAborted()
    const browser = await attach(socket, signal)
    const context = browser.contexts()[0]
    if (!context) {
      await browser.close()
      throw unavailable()
    }
    // For a CDP attachment, close the client connection only. The provider owns the browser and tabs.
    return { context, connectionId: connection.id, close: () => browser.close() }
  }
}
