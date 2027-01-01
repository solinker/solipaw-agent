import { EventEmitter, on } from 'node:events'
import type { ServerInputs } from '@solipaw/api'
import type { ServerApi } from '../sync/server-api'
import type { ServerCallContext } from '../sync/server-client'
import type { BrowserSettingsStore } from '../browsers/browser-settings-store'
import type { ExtensionStore } from '../browsers/extension-store'
import type { ProxyPool } from '../browsers/proxy-pool'
import type { FingerprintBrowsers } from '../browsers/fingerprint-browsers'
import type { StorageSpace } from '../storage-space/service'
import type { LocalProfiles } from './profiles'
import type { LocalProxies } from './proxies'
import type { LocalExtensions } from './extensions'
import type { LocalRecords } from './records'

type Location = 'local' | 'cloud'
export type WorkspaceResources = {
  browsers: BrowserSettingsStore
  fingerprintBrowsers: FingerprintBrowsers
  extensions: ExtensionStore
  proxyPool: ProxyPool
  storage: StorageSpace
}
type Labels = ServerInputs['fingerprintLabels']
type Proxies = ServerInputs['proxyPool']
type Sources = Proxies['sources']

/** Only these paths can be delegated. Passwords, subscription URLs, packages and launch tickets stay in Core. */
function handlers(profiles: LocalProfiles, proxies: LocalProxies, extensions: LocalExtensions) {
  return {
    'fingerprints.options': () => profiles.options(),
    'fingerprints.capacity': () => ({ remaining: null, limiting: null }),
    'fingerprints.syncDefaults': () => [],
    'fingerprints.setSyncDefaults': () => { throw new Error('本地工作空间不支持云同步') },
    'fingerprintLabels.list': () => profiles.labels(),
    'fingerprintLabels.save': (input: Labels['save']) => profiles.saveLabel(input),
    'fingerprintLabels.remove': (input: Labels['remove']) => profiles.removeLabel(input),
    'fingerprintLabels.annotations': (input: Labels['annotations']) => profiles.annotations(input),
    'fingerprintLabels.annotate': (input: Labels['annotate']) => profiles.annotate(input),
    'fingerprintLeases.list': () => [],
    'fingerprintExtensions.list': () => extensions.list(),
    'fingerprintExtensions.usage': () => extensions.usage(),
    'fingerprintExtensions.remove': (input: ServerInputs['fingerprintExtensions']['remove']) => extensions.remove(input.ids),
    'proxyPool.list': () => proxies.list(),
    'proxyPool.save': (input: Proxies['save']) => proxies.save(input),
    'proxyPool.remove': (input: Proxies['remove']) => proxies.remove(input),
    'proxyPool.move': (input: Proxies['move']) => proxies.move(input),
    'proxyPool.chain': (input: Proxies['chain']) => proxies.chain(input),
    'proxyPool.import': (input: Proxies['import']) => proxies.import(input),
    'proxyPool.sources.list': () => proxies.sources.list(),
    'proxyPool.sources.save': (input: Sources['save']) => proxies.saveSource(input),
    'proxyPool.sources.remove': (input: Sources['remove']) => proxies.removeSource(input),
    'proxyPool.sources.match': (input: Sources['match']) => proxies.match(input),
    'proxyPool.sources.apply': (input: Sources['apply']) => proxies.apply(input),
  }
}

const selectionKey = 'workspace.selection'
/** Account changes and explicit selection are the only transitions. A failed cloud request never falls back to a local write. */
export class Workspace {
  private readonly events = new EventEmitter()
  private readonly localCalls: ReturnType<typeof handlers>
  private selection: Location
  private user: string | null = null
  constructor(
    private readonly server: ServerApi, private readonly records: LocalRecords,
    private readonly spaces: Record<Location, WorkspaceResources>,
    profiles: LocalProfiles, proxies: LocalProxies, extensions: LocalExtensions,
    private readonly onChange: () => void,
  ) {
    this.localCalls = handlers(profiles, proxies, extensions)
    this.selection = records.values.get<Location>(selectionKey) === 'cloud' ? 'cloud' : 'local'
  }
  get local() { return this.selection === 'local' }
  get active() {
    if (!this.local && !this.user) throw new Error('云端工作空间暂不可用，请重新登录或选择本地工作空间')
    return this.spaces[this.selection]
  }
  async owner() {
    if (this.local) return 'local'
    if (!this.user) throw new Error('云端工作空间暂不可用，请重新登录或选择本地工作空间')
    return this.user
  }
  async location() { return this.selection }
  async *changes(signal?: AbortSignal) {
    if (signal?.aborted) return
    const updates = on(this.events, 'change', { signal })
    try {
      // 先订阅再通知读取，账号恢复与端口建立的先后顺序不影响初始状态。
      yield this.selection
      for await (const _event of updates) yield this.selection
    } catch (cause) {
      if (!signal?.aborted) throw cause
    } finally {
      await updates.return?.()
    }
  }
  private activate(location: Location) {
    this.selection = location
    this.records.values.set(selectionKey, location)
    this.spaces.local.fingerprintBrowsers.setMirrorOwner(this.local ? 'local' : null)
    this.spaces.cloud.fingerprintBrowsers.setMirrorOwner(this.local ? null : this.user)
    this.onChange()
    this.events.emit('change')
  }
  setUser(owner: string | null) {
    if (this.user === owner) return
    this.user = owner
    // 凭据失效时锁住旧的云页面，直到用户明确切换。禁止把迟到的云端写入转入本地。
    const location = owner ? this.records.values.get<Location>('workspace.choice:' + owner) ?? 'cloud' : this.selection
    this.activate(location)
  }
  async select(location: Location) {
    if (location === 'cloud' && !this.user) throw new Error('请先登录')
    if (this.selection === location) return
    if (this.user) this.records.values.set('workspace.choice:' + this.user, location)
    this.activate(location)
  }
  async call(path: string, input: unknown) {
    if (!Object.hasOwn(this.localCalls, path)) throw new Error('未支持的工作空间操作')
    if (this.local) return this.localCalls[path as keyof typeof this.localCalls](input as never)
    if (!this.user) throw new Error('云端工作空间暂不可用')
    return this.server.call((client, options) => {
      const procedure = path.split('.').reduce<unknown>((target, key) => (target as Record<string, unknown>)[key], client)
      return (procedure as (data: unknown, opts: { context: ServerCallContext }) => Promise<unknown>)(input, options)
    })
  }
}
