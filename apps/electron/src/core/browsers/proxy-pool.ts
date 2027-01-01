import {
  defaultProxyCheckSettings,
  MAX_POOL_CHAIN,
  MAX_POOL_IMPORT,
  needsProxyCore,
  poolCheckDue,
  proxyCheckSettingsSchema,
  rankPoolProxies,
  RequestError,
  sourceRefreshDue,
  type FingerprintProxyExit,
  type NativeProxyType,
  type ProxyCheckSettings,
  type ProxyConnection,
  type ProxyImportParse,
  type ProxyNode,
  type ProxyPoolCheck,
  type ProxyPoolEntry,
  type ProxyPoolQuality,
  type ProxyPoolRef,
  type ProxyPoolSource,
  type ProxyPoolType,
} from '@solipaw/contracts'
import { probeProxyExit, probeProxyLatency, probeProxyQuality, proxyHttpGet, type ExitProxy, type ProxyQuality } from '@solipaw/engine'
import type { ServerApi } from '../sync/server-api'
import type { BridgeEntry, ProxyChain } from './proxy-bridge'
import { parseProxyImport } from './proxy-import'

/** 连接用的明文（`serverContract.proxyPool.secrets`）。 */
export type PoolSecret = { id: string; name: string; type: ProxyPoolType; connection: ProxyConnection; upstreamId: string | null }
export type PoolCheckResult = { id: string; check: ProxyPoolCheck; quality?: ProxyPoolQuality; exit?: FingerprintProxyExit }
type SourceSync = { updated: number; missing: number }
type SourceItems = { name: string; connection: ProxyConnection }[]
type ChainItem = { id: string; name: string; chain?: ProxyChain; error?: string }

/** 服务器上的代理配置（`serverContract.proxyPool`）里 core 用到的部分。 */
export interface ProxyPoolPort {
  list(): Promise<ProxyPoolEntry[]>
  secrets(ids: string[]): Promise<PoolSecret[]>
  recordChecks(results: PoolCheckResult[]): Promise<void>
  sources: {
    list(): Promise<ProxyPoolSource[]>
    secret(id: string): Promise<{ url: string; fetchVia: string | null }>
    sync(id: string, result: { ok: true; items: SourceItems } | { ok: false; error: string }): Promise<SourceSync>
  }
}

export function serverProxyPool(server: Pick<ServerApi, 'call'>): ProxyPoolPort {
  return {
    list: () => server.call((client, options) => client.proxyPool.list(undefined, options)),
    secrets: (ids) => server.call((client, options) => client.proxyPool.secrets({ ids }, options)),
    recordChecks: async (results) => {
      await server.call((client, options) => client.proxyPool.recordChecks({ results }, options))
    },
    sources: {
      list: () => server.call((client, options) => client.proxyPool.sources.list(undefined, options)),
      secret: (id) => server.call((client, options) => client.proxyPool.sources.secret({ id }, options)),
      sync: (id, result) => server.call((client, options) => client.proxyPool.sources.sync({ id, result }, options)),
    },
  }
}

/** 检测用的探针；测试里换成假的。`signal` 取消时出口和 IP 质量的查询立刻断开。 */
export interface ProxyProbes {
  latency(proxy: ExitProxy, options: { timeoutMs: number; targets?: readonly string[] }): Promise<number>
  exit(proxy: ExitProxy, signal?: AbortSignal): Promise<FingerprintProxyExit>
  quality(proxy: ExitProxy, signal?: AbortSignal): Promise<ProxyQuality>
  /** 拉订阅：经代理（不传时直连）GET。 */
  fetch(proxy: ExitProxy | undefined, url: string): Promise<{ status: number; body: Buffer }>
}
/** 订阅服务按客户端返回不同的格式：报成 Clash 系的客户端拿到的是带 `proxies` 的 YAML。 */
const SUBSCRIPTION_HEADERS = { 'User-Agent': 'clash-verge/v2.2.0 mihomo/1.19', Accept: 'application/yaml,text/yaml,text/plain,*/*' }
const engineProbes: ProxyProbes = {
  latency: (proxy, options) => probeProxyLatency(proxy, options),
  exit: (proxy, signal) => probeProxyExit(proxy, signal ? { signal } : {}),
  quality: (proxy, signal) => probeProxyQuality(proxy, signal ? { signal } : {}),
  fetch: (proxy, url) => proxyHttpGet(proxy, url, { headers: SUBSCRIPTION_HEADERS, maxBytes: 8 * 1024 * 1024, timeoutMs: 20_000 }),
}

/** 本机桥接（`ProxyBridges`）里 ProxyPool 用到的部分：检测一批开一个进程，启动浏览器按链租用。 */
export interface PoolBridges {
  open(chains: readonly ProxyChain[]): Promise<{ entries: BridgeEntry[]; stop(): Promise<void> }>
  lease(chain: ProxyChain): Promise<BridgeEntry & { release(): void }>
}

/** 启动时换成的代理：交给内核的地址、账号和密码；经本机桥接的有 `release`（浏览器关掉时调用）。 */
export type ResolvedPoolProxy = {
  id: string
  name: string
  proxy: { server: string; username?: string }
  password?: string
  /** 经本机 mihomo：地址是本机的，出口不能按它记。 */
  bridged: boolean
  release?: () => void
}

/** 按分组启动时最多试几个，每个等多久。 */
const GROUP_ATTEMPTS = 5
const GROUP_ATTEMPT_TIMEOUT = 6_000
/** 定时任务：多久看一次，每次最多测几个。 */
const AUTO_INTERVAL = 60_000
const AUTO_BATCH = 20

const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300)
const nativeProxy = (connection: Extract<ProxyConnection, { kind: 'native' }>): ExitProxy => ({
  server: connection.server,
  ...(connection.username && { username: connection.username, ...(connection.password && { password: connection.password }) }),
})
/** 一跳原生代理、没有前置代理时直接用，不经 mihomo。 */
const directOf = (chain: ProxyChain) => {
  const only = chain.length === 1 ? chain[0]!.connection : undefined
  return only?.kind === 'native' ? nativeProxy(only) : null
}
const entryProxy = (entry: BridgeEntry): ExitProxy => ({ server: entry.server, username: entry.username, password: entry.password })
/** 和节点内容无关的错误（没装上内核），逐个再起也一样。 */
const coreProblem = (error: unknown) => /代理内核(下载|解压|不支持)|内核安装包|不能使用节点/.test(message(error))

async function eachLimited<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++]!)
  }))
}

/**
 * 代理配置在 core 的部分：检测（连通和延迟、出口、IP 质量）、定时检测和订阅更新、导入解析，
 * 以及启动时把配置的引用换成能连的代理。明文只在用的时候向服务器取，不留在本机。节点和链式代理经本机 mihomo（`bridges`）。
 */
export class ProxyPool {
  private autoTimer: ReturnType<typeof setInterval> | undefined
  private autoRunning = false
  /** 自动更新失败的订阅：什么时候失败的（这次运行里），30 分钟后再试。 */
  private readonly sourceFailures = new Map<string, number>()

  constructor(
    private readonly port: ProxyPoolPort,
    private readonly probes: ProxyProbes = engineProbes,
    private readonly now: () => number = Date.now,
    private readonly options: {
      bridges?: PoolBridges
      /** 检测设置的存取（core 的本机键值表）；省略时用默认值、改不了。 */
      settings?: { get(): unknown; set(value: ProxyCheckSettings): void }
    } = {},
  ) {}

  /** 检测设置：存的不合法（比如旧版本写的）时用默认值。 */
  settings(): ProxyCheckSettings {
    const stored = this.options.settings?.get()
    const parsed = proxyCheckSettingsSchema.safeParse({ ...defaultProxyCheckSettings, ...(stored && typeof stored === 'object' ? stored : {}) })
    return parsed.success ? parsed.data : defaultProxyCheckSettings
  }
  updateSettings(patch: Partial<ProxyCheckSettings>) {
    if (!this.options.settings) throw new Error('检测设置不可用')
    const next = proxyCheckSettingsSchema.parse({ ...this.settings(), ...patch })
    this.options.settings.set(next)
    return next
  }

  private requireBridges() {
    if (!this.options.bridges) throw new Error('这台电脑上不能使用节点和链式代理')
    return this.options.bridges
  }

  /** 这些代理各自的链（前置代理在前），顺序同 `ids`，不存在的不返回。前置代理不在了、或超过层数时那一条报错。 */
  private async chains(ids: readonly string[]): Promise<ChainItem[]> {
    const known = new Map<string, PoolSecret>()
    let missing = [...new Set(ids)]
    for (let round = 0; round < MAX_POOL_CHAIN && missing.length; round++) {
      for (let start = 0; start < missing.length; start += 100)
        for (const secret of await this.port.secrets(missing.slice(start, start + 100))) known.set(secret.id, secret)
      missing = [...new Set([...known.values()].flatMap((secret) =>
        secret.upstreamId && !known.has(secret.upstreamId) ? [secret.upstreamId] : []))]
    }
    return ids.flatMap((id): ChainItem[] => {
      const secret = known.get(id)
      if (!secret) return []
      const hops: PoolSecret[] = []
      for (let current: PoolSecret | undefined = secret; current; current = current.upstreamId ? known.get(current.upstreamId) : undefined) {
        hops.unshift(current)
        if (hops.length > MAX_POOL_CHAIN) return [{ id, name: secret.name, error: '链式代理层数过多' }]
        if (current.upstreamId && !known.has(current.upstreamId)) return [{ id, name: secret.name, error: '前置代理已不在代理配置中' }]
      }
      return [{ id, name: secret.name, chain: hops.map((hop) => ({ name: hop.name, connection: hop.connection })) }]
    })
  }

  /**
   * 检测这些代理并记到服务器（按检测设置：连通和延迟，可选出口、IP 质量，后两项查不到不算失败）。经 mihomo 的这一批
   * 共用一个进程；进程起不来时（某个节点的内容 mihomo 不认）逐个单独起，问题只落在那一个上。
   */
  async check(ids: readonly string[]): Promise<PoolCheckResult[]> {
    const settings = this.settings()
    const results = new Map<string, PoolCheckResult>()
    const fail = (id: string, error: string) => results.set(id, { id, check: { ok: false, error, checkedAt: this.now() } })
    for (let start = 0; start < ids.length; start += 100) {
      const chains = await this.chains(ids.slice(start, start + 100))
      const direct: { id: string; proxy: ExitProxy }[] = []
      const bridged: { id: string; chain: ProxyChain }[] = []
      for (const item of chains) {
        if (!item.chain) fail(item.id, item.error ?? '连接失败')
        else {
          const proxy = directOf(item.chain)
          if (proxy) direct.push({ id: item.id, proxy })
          else bridged.push({ id: item.id, chain: item.chain })
        }
      }
      await eachLimited(direct, settings.concurrency, async ({ id, proxy }) => {
        results.set(id, await this.probe(id, proxy, settings))
      })
      if (bridged.length) await this.checkBridged(bridged, settings, results, fail)
    }
    const ordered = ids.flatMap((id) => results.get(id) ?? [])
    for (let start = 0; start < ordered.length; start += 100)
      await this.port.recordChecks(ordered.slice(start, start + 100))
    return ordered
  }

  private async checkBridged(
    items: readonly { id: string; chain: ProxyChain }[],
    settings: ProxyCheckSettings,
    results: Map<string, PoolCheckResult>,
    fail: (id: string, error: string) => void,
  ) {
    const run = async (batch: readonly { id: string; chain: ProxyChain }[]) => {
      const bridge = await this.requireBridges().open(batch.map((item) => item.chain))
      try {
        await eachLimited(batch.map((item, index) => ({ ...item, entry: bridge.entries[index]! })), settings.concurrency, async (item) => {
          results.set(item.id, await this.probe(item.id, entryProxy(item.entry), settings))
        })
      } finally {
        await bridge.stop()
      }
    }
    try {
      await run(items)
    } catch (error) {
      if (items.length === 1 || coreProblem(error)) {
        for (const item of items) fail(item.id, message(error))
        return
      }
      await eachLimited(items, Math.min(settings.concurrency, 3), async (item) => {
        await run([item]).catch((cause: unknown) => fail(item.id, message(cause)))
      })
    }
  }

  /**
   * 检测还没保存的代理（添加或修改时填着的）：和 `check` 一样测，但不记到服务器。`id` 是正在修改的代理：原生代理没填密码、
   * 节点没给内容时用它已保存的。
   */
  async test(draft: {
    id?: string | undefined
    upstreamId: string | null
    connection: { kind: 'native'; server: string; username?: string | undefined; password?: string | undefined } | { kind: 'node'; node?: ProxyNode | undefined }
  }): Promise<PoolCheckResult> {
    const settings = this.settings()
    const id = draft.id ?? ''
    const failed = (error: string): PoolCheckResult => ({ id, check: { ok: false, error, checkedAt: this.now() } })
    const draftConnection = draft.connection
    const needsSaved = draftConnection.kind === 'native' ? Boolean(draftConnection.username && !draftConnection.password) : !draftConnection.node
    const saved = draft.id && needsSaved ? (await this.port.secrets([draft.id]))[0]?.connection : undefined
    let connection: ProxyConnection
    if (draftConnection.kind === 'native') {
      const password = draftConnection.password ?? (saved?.kind === 'native' ? saved.password : undefined)
      connection = {
        kind: 'native',
        server: draftConnection.server,
        ...(draftConnection.username && { username: draftConnection.username }),
        ...(password && { password }),
      }
    } else {
      const node = draftConnection.node ?? (saved?.kind === 'node' ? saved.node : undefined)
      if (!node) return failed('请填写节点内容')
      connection = { kind: 'node', node }
    }
    let chain: ProxyChain = [{ name: '', connection }]
    if (draft.upstreamId) {
      const [upstream] = await this.chains([draft.upstreamId])
      if (!upstream?.chain) return failed(upstream?.error ?? '前置代理已不在代理配置中')
      if (upstream.chain.length + 1 > MAX_POOL_CHAIN) return failed(`链式代理最多 ${MAX_POOL_CHAIN} 层`)
      chain = [...upstream.chain, ...chain]
    }
    const direct = directOf(chain)
    if (direct) return this.probe(id, direct, settings)
    try {
      const bridge = await this.requireBridges().open([chain])
      try {
        return await this.probe(id, entryProxy(bridge.entries[0]!), settings)
      } finally {
        await bridge.stop()
      }
    } catch (error) {
      return failed(message(error))
    }
  }

  /**
   * 三项同时开始，总时间取最慢的一项而不是相加。连通失败时出口和 IP 质量的查询立刻取消，只报连不上的原因。
   */
  private async probe(id: string, proxy: ExitProxy, settings: ProxyCheckSettings): Promise<PoolCheckResult> {
    const checkedAt = this.now()
    const cancel = new AbortController()
    const skipped = () => Promise.reject(new Error('没有查询'))
    // 立刻接住结果：连通检测还没回来时它们先失败，也不算未处理的拒绝。
    const lookups = Promise.allSettled([
      settings.exit ? this.probes.exit(proxy, cancel.signal) : skipped(),
      settings.quality ? this.probes.quality(proxy, cancel.signal) : skipped(),
    ])
    let latencyMs: number
    try {
      latencyMs = await this.probes.latency(proxy, { timeoutMs: settings.timeoutSeconds * 1000, targets: settings.targets })
    } catch (error) {
      cancel.abort()
      return { id, check: { ok: false, error: message(error) || '连接失败', checkedAt } }
    }
    const [exit, quality] = await lookups
    return {
      id,
      check: { ok: true, latencyMs, checkedAt },
      ...(exit.status === 'fulfilled' && { exit: exit.value }),
      ...(quality.status === 'fulfilled' && { quality: { ...quality.value, checkedAt } }),
    }
  }

  /**
   * 配置引用的代理换成连接用的。引用单个代理时直接用它（不先测，连不上由浏览器报）；引用分组时按 `rankPoolProxies`
   * 依次快速测一遍，用第一个连得通的，测过的结果顺带记下。节点和链式代理租用本机桥接，浏览器关掉时 `release`。
   */
  async resolve(ref: ProxyPoolRef): Promise<ResolvedPoolProxy> {
    if (ref.kind === 'proxy') {
      const [item] = await this.chains([ref.id])
      if (!item) throw new Error('配置引用的代理已不在代理配置中，请在配置中重新选择代理')
      if (!item.chain) throw new Error(`代理“${item.name}”无法使用：${item.error ?? '连接失败'}`)
      return this.connect(item.id, item.name, item.chain)
    }
    const members = (await this.port.list()).filter((entry) => entry.group === ref.group)
    if (!members.length) throw new Error(`代理配置分组“${ref.group}”里没有代理`)
    const candidates = rankPoolProxies(members, this.now()).slice(0, GROUP_ATTEMPTS)
    const chains = await this.chains(candidates.map((entry) => entry.id))
    const settings = this.settings()
    const tried: PoolCheckResult[] = []
    try {
      for (const item of chains) {
        const checkedAt = this.now()
        if (!item.chain) {
          tried.push({ id: item.id, check: { ok: false, error: item.error ?? '连接失败', checkedAt } })
          continue
        }
        let resolved: ResolvedPoolProxy | undefined
        try {
          resolved = await this.connect(item.id, item.name, item.chain)
          const proxy: ExitProxy = {
            server: resolved.proxy.server,
            ...(resolved.proxy.username && { username: resolved.proxy.username, ...(resolved.password && { password: resolved.password }) }),
          }
          const latencyMs = await this.probes.latency(proxy, { timeoutMs: GROUP_ATTEMPT_TIMEOUT, targets: settings.targets })
          tried.push({ id: item.id, check: { ok: true, latencyMs, checkedAt } })
          return resolved
        } catch (error) {
          resolved?.release?.()
          tried.push({ id: item.id, check: { ok: false, error: message(error) || '连接失败', checkedAt } })
        }
      }
    } finally {
      // 只是列表里的显示：记不下来不影响启动。
      if (tried.length) await this.port.recordChecks(tried).catch(() => undefined)
    }
    throw new Error(`代理配置分组“${ref.group}”中的 ${tried.length} 个代理均无法连接，请检查代理或更换分组`)
  }

  private async connect(id: string, name: string, chain: ProxyChain): Promise<ResolvedPoolProxy> {
    const direct = directOf(chain)
    if (direct) {
      if (direct.username && !direct.password) throw new Error(`代理“${name}”缺少密码，请在代理配置里重新填写`)
      return {
        id, name, bridged: false,
        proxy: { server: direct.server, ...(direct.username && { username: direct.username }) },
        ...(direct.password && { password: direct.password }),
      }
    }
    const lease = await this.requireBridges().lease(chain)
    return { id, name, bridged: true, proxy: { server: lease.server, username: lease.username }, password: lease.password, release: lease.release }
  }

  /**
   * 保存配置前校验用：引用的代理，或分组里排在最前的那个（不测、不起桥接）。经 mihomo 的按本机 SOCKS5 的样子校验，
   * 和启动时交给内核的一样。分组是空的时报错。
   */
  async sample(ref: ProxyPoolRef): Promise<ResolvedPoolProxy> {
    let id = ref.kind === 'proxy' ? ref.id : undefined
    if (ref.kind === 'group') {
      id = rankPoolProxies((await this.port.list()).filter((item) => item.group === ref.group), this.now())[0]?.id
      if (!id) throw new RequestError(`代理配置分组“${ref.group}”里没有代理`, 400)
    }
    const [secret] = await this.port.secrets([id!])
    if (!secret) throw new RequestError('配置引用的代理已不在代理配置中，请在配置中重新选择代理', 400)
    if (needsProxyCore({ type: secret.type, upstreamId: secret.upstreamId }))
      return { id: secret.id, name: secret.name, bridged: true, proxy: { server: 'socks5://127.0.0.1:1080', username: 'solipaw' }, password: 'solipaw' }
    return this.connect(secret.id, secret.name, [{ name: secret.name, connection: secret.connection }])
  }

  /** 解析要导入的文本（`proxy-import.ts`），最多 `MAX_POOL_IMPORT` 条。 */
  parseImport(text: string, scheme: NativeProxyType): ProxyImportParse {
    const parsed = parseProxyImport(text, scheme)
    if (parsed.items.length <= MAX_POOL_IMPORT) return parsed
    return {
      ...parsed,
      items: parsed.items.slice(0, MAX_POOL_IMPORT),
      invalid: [...parsed.invalid, { line: 0, text: '', message: `一次最多导入 ${MAX_POOL_IMPORT} 个，多出的没有列出` }],
    }
  }

  /**
   * 拉一个订阅并解析：经 `fetchVia`（池里的代理）或直连，最多 `MAX_POOL_IMPORT` 个。订阅里的名称用来对齐：没有名称的按
   * 位置起名（拉取给页面挑和之后更新都这样起，才对得上），重名的照原样（服务器按先后对上）。一个节点都没有时报错。
   */
  async fetchSource(url: string, fetchVia: string | null): Promise<ProxyImportParse & { items: SourceItems }> {
    let bridge: { stop(): Promise<void> } | undefined
    let proxy: ExitProxy | undefined
    try {
      if (fetchVia) {
        const [item] = await this.chains([fetchVia])
        if (!item?.chain) throw new Error(item?.error ?? '拉取订阅用的代理已不在代理配置中')
        proxy = directOf(item.chain) ?? undefined
        if (!proxy) {
          const opened = await this.requireBridges().open([item.chain])
          bridge = opened
          proxy = entryProxy(opened.entries[0]!)
        }
      }
      const { status, body } = await this.probes.fetch(proxy, url)
      if (status < 200 || status >= 300) throw new Error(`订阅返回状态 ${status}`)
      const parsed = this.parseImport(body.toString('utf8'), 'http')
      if (!parsed.items.length)
        throw new Error(parsed.invalid.length ? `订阅里的 ${parsed.invalid.length} 个节点都无法使用` : '订阅里没有节点')
      return {
        ...parsed,
        items: parsed.items.map((item, index) => ({ name: (item.name ?? `节点 ${index + 1}`).slice(0, 100), connection: item.connection })),
      }
    } finally {
      await bridge?.stop()
    }
  }

  /** 重新拉取已保存订阅的节点，供页面对比已导入节点后重新勾选；`fetchVia` 省略时沿用订阅保存的值。 */
  async fetchSavedSource(id: string, fetchVia?: string | null): Promise<ProxyImportParse & { items: SourceItems }> {
    const secret = await this.port.sources.secret(id)
    return this.fetchSource(secret.url, fetchVia !== undefined ? fetchVia : secret.fetchVia)
  }

  /** 更新订阅；失败时原因也记到订阅上。 */
  async refreshSource(id: string): Promise<{ id: string; ok: boolean; error?: string } & Partial<SourceSync>> {
    let items: SourceItems
    try {
      const { url, fetchVia } = await this.port.sources.secret(id)
      items = (await this.fetchSource(url, fetchVia)).items
    } catch (error) {
      this.sourceFailures.set(id, this.now())
      await this.port.sources.sync(id, { ok: false, error: message(error) }).catch(() => undefined)
      return { id, ok: false, error: message(error) }
    }
    this.sourceFailures.delete(id)
    return { id, ok: true, ...(await this.port.sources.sync(id, { ok: true, items })) }
  }

  /**
   * 定时任务，每分钟一次：到期的订阅（开着自动更新的）挨个更新；开着定时检测时测到期的代理（按检测设置的间隔），
   * 每次最多 20 个。没登录时跳过；一次没做完不会叠着开始下一次。
   */
  startAuto(options: { signedIn: () => Promise<boolean>; log: (message: string) => void }) {
    this.stopAuto()
    this.autoTimer = setInterval(() => {
      if (this.autoRunning) return
      this.autoRunning = true
      void (async () => {
        if (!(await options.signedIn())) return
        const now = this.now()
        for (const source of await this.port.sources.list()) {
          if (!sourceRefreshDue(source, now, this.sourceFailures.get(source.id))) continue
          const result = await this.refreshSource(source.id)
          if (!result.ok) options.log(`订阅 ${source.name}：${result.error}`)
        }
        const settings = this.settings()
        if (!settings.auto) return
        const due = (await this.port.list()).filter((entry) => poolCheckDue(entry.check, now, settings))
        if (due.length) await this.check(due.slice(0, AUTO_BATCH).map((entry) => entry.id))
      })()
        .catch((error: unknown) => options.log(message(error)))
        .finally(() => {
          this.autoRunning = false
        })
    }, AUTO_INTERVAL)
    this.autoTimer.unref?.()
  }

  stopAuto() {
    if (this.autoTimer) clearInterval(this.autoTimer)
    this.autoTimer = undefined
  }
}
