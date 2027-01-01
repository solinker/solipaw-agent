import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { FingerprintBrowserActivity } from '@solipaw/api/desktop'
import { fingerprintStartupOf, isFirefoxKernel, parseStartPageHash, type FingerprintCacheType, type FingerprintProfile } from '@solipaw/contracts'
import { openBrowser, withClosedBrowserProfiles, type BrowserSession } from '@solipaw/engine'
import type { BrowserContext, Page } from 'playwright-core'
import type { FingerprintLauncher } from './fingerprint-launch'
import type { BrowserSettingsStore } from './browser-settings-store'
import { hasPendingUpload } from './config-snapshots'
import { clearFingerprintCache, fingerprintCacheUsage, fingerprintDataInUse } from './fingerprint-cache'

/** 启动页打开过的标记文件，放在配置的数据目录里：之后再打开这个配置不再加启动页。 */
const START_PAGE_MARKER = 'start-page-shown'

type StartupPages = { urls: string[]; shown?: string }

const isBlankTab = (url: string) => url === 'about:blank' || url === 'about:newtab' || url === 'about:home' || url === 'chrome://newtab/' || url === 'chrome://new-tab-page/'

/** 换电脑后可能恢复了同一配置的启动页，地址里的启动时间会不同。 */
function isStartPage(url: string, start: string, id: string) {
  if (url === start) return true
  const current = URL.parse(url)
  const target = URL.parse(start)
  return current && target && current.origin === target.origin && current.pathname === target.pathname &&
    parseStartPageHash(current.hash)?.id === id
}

/** 原生恢复时引擎已移除 Playwright 的空白页。只复用单独的空白页，保留用户主动留下的新标签。 */
async function gotoStartupPages(session: BrowserSession, { urls, shown }: StartupPages, id: string) {
  const pages = session.context.pages().filter((page) => !page.isClosed())
  const blank = pages.length === 1 && isBlankTab(pages[0]!.url()) ? pages[0] : undefined
  for (const [index, url] of urls.entries()) {
    if (index === 0 && shown && pages.some((page) => isStartPage(page.url(), url, id))) continue
    const page = index === 0 && blank ? blank : await session.context.newPage()
    void page.goto(url, { waitUntil: 'commit' }).catch(() => undefined)
  }
  if (shown) await mkdir(path.dirname(shown), { recursive: true }).then(() => writeFile(shown, '')).catch(() => undefined)
}

type Entry = { owner: string; kernel: FingerprintProfile['kernel']; session: BrowserSession; name: string; mirrorable: boolean; syncDir?: string }
type Phase = FingerprintBrowserActivity['phase']

/** 专用指纹浏览器的窗口生命周期。最后一个标签页关闭后保存快照并释放占用。 */
export class FingerprintBrowsers {
  private readonly sessions = new Map<string, Entry>()
  private readonly opening = new Map<string, Promise<Entry>>()
  private readonly closing = new Map<string, Promise<void>>()
  private readonly phases = new Map<string, Phase>()
  private blocked = false
  private mirrorOwner: string | null = null
  private readonly activityListeners = new Set<() => void>()
  constructor(
    private readonly settings: BrowserSettingsStore,
    private readonly launcher: FingerprintLauncher,
    private readonly owner: () => Promise<string | null>,
    private readonly startPage: ((profile: FingerprintProfile) => string) | undefined,
    private readonly onActivity?: (blocked: boolean, count: number) => void,
  ) {}

  activeCount() {
    return new Set([...this.sessions.keys(), ...this.opening.keys(), ...this.closing.keys()]).size
  }

  restrictForUpdate(blocked: boolean) {
    this.blocked = blocked
    this.reportActivity()
  }

  private reportActivity() {
    this.onActivity?.(this.blocked, this.activeCount())
  }

  /** 账号变化时同时更新已有订阅的窗口名称和投屏可见范围。 */
  setMirrorOwner(owner: string | null) {
    if (this.mirrorOwner === owner) return false
    this.mirrorOwner = owner
    for (const listener of this.activityListeners) listener()
    return true
  }
  mirrorContext(id: string): BrowserContext | undefined {
    const entry = this.sessions.get(id)
    return entry?.mirrorable && entry.owner === this.mirrorOwner ? entry.session.context : undefined
  }

  async agentContext(id: string, signal: AbortSignal): Promise<BrowserContext> {
    const owner = await this.owner()
    if (!owner || owner !== this.mirrorOwner) throw new Error('工作空间已切换')
    if (!this.sessions.has(id)) {
      const profile = await this.settings.fingerprint(owner, id)
      signal.throwIfAborted()
      if (owner !== this.mirrorOwner || profile?.kernel !== 'm159') throw new Error('请选择 m159 配置')
      await this.open(id)
    }
    signal.throwIfAborted()
    const entry = this.sessions.get(id)
    if (!entry || entry.kernel !== 'm159' || entry.owner !== owner || owner !== this.mirrorOwner)
      throw new Error('当前浏览器不支持助手')
    return entry.session.context
  }

  /** 已打开时把窗口切到前面。启动和收尾都纳入更新准入的活动计数。 */
  async open(id: string) {
    let entry = this.sessions.get(id)
    if (!entry) {
      let pending = this.opening.get(id)
      if (!pending) {
        if (this.blocked) throw new Error('正在等待客户端更新，暂时不能启动浏览器')
        pending = this.begin(id).catch((error: unknown) => {
          this.setPhase(id, this.phases.get(id) === 'syncing' ? 'retry' : undefined)
          throw error
        }).finally(() => {
          this.opening.delete(id)
          this.reportActivity()
        })
        this.opening.set(id, pending)
        this.reportActivity()
      }
      entry = await pending
    }
    await (await entry.session.page()).bringToFront().catch(() => undefined)
  }

  private async begin(id: string): Promise<Entry> {
    await this.closing.get(id)
    this.setPhase(id, 'starting')
    const owner = await this.owner()
    if (!owner) throw new Error('请先登录')
    const profile = await this.settings.fingerprint(owner, id)
    if (!profile) throw new Error('配置不存在或已删除，请刷新列表')
    const startup = this.startupUrls(owner, profile)
    const launch = await this.launcher.resolve(owner, profile)
    const prepare = launch.prepareSync
    const syncDir = prepare ? launch.userDataDir : undefined
    if (prepare) launch.prepareSync = async () => {
      this.setPhase(id, 'syncing')
      const sync = await prepare()
      this.setPhase(id, 'starting')
      return sync
    }
    const session = await openBrowser(launch).catch((error: unknown) => {
      if (!launch.requestTicket && error instanceof Error && /FP_TICKET|启动票据|attestation|signature|ticket/i.test(error.message))
        throw new Error('当前内核需要启动授权，请登录后再试或使用支持本机启动的内核。')
      throw error
    })
    try {
      if (startup.urls.length) await gotoStartupPages(session, startup, id)
    } catch (error) {
      await session.close().catch(() => undefined)
      throw error
    }
    const entry: Entry = {
      owner, session, syncDir, kernel: profile.kernel,
      name: profile.name,
      mirrorable: !isFirefoxKernel(profile.kernel),
    }
    const end = () => {
      if (this.sessions.get(id) === entry) void this.finish(id, entry)
    }
    const watch = (page: Page) =>
      page.once('close', () => {
        if (!session.context.pages().some((other) => !other.isClosed())) end()
      })
    session.context.pages().forEach(watch)
    session.context.on('page', watch)
    session.context.once('close', end)
    this.sessions.set(id, entry)
    this.setPhase(id, 'running')
    this.reportActivity()
    void this.settings.markOpened(id)
    return entry
  }
  /**
   * 界面上打开时要打开的网址：启动页只在这个配置第一次打开时加（`shown` 是标记文件，打开成功后写入）；
   * “指定网页”每次都加。没有启动页或没有数据目录时只有指定网页。
   */
  private startupUrls(owner: string, profile: FingerprintProfile): StartupPages {
    const startup = fingerprintStartupOf(profile)
    const pages = startup.mode === 'urls' ? [...startup.urls] : []
    const shown = path.join(this.settings.fingerprintDataDir(owner, profile), START_PAGE_MARKER)
    if (!this.startPage || existsSync(shown)) return { urls: pages }
    return { urls: [this.startPage(profile), ...pages], shown }
  }
  /** 点击关闭和关闭最后一个窗口共用同一次收尾。上传结束前占用目录，退出时也要等它。 */
  private finish(id: string, entry: Entry) {
    this.sessions.delete(id)
    this.setPhase(id, entry.syncDir ? 'uploading' : 'closing')
    const closing = entry.session.close().catch(() => undefined).finally(async () => {
      const retry = entry.syncDir && (this.settings.syncFailed(id) || await hasPendingUpload(entry.syncDir))
      this.closing.delete(id)
      this.setPhase(id, retry ? 'retry' : undefined)
      this.reportActivity()
    })
    this.closing.set(id, closing)
    this.reportActivity()
    return closing
  }
  async close(id: string) {
    const opening = this.opening.get(id)
    if (opening) await opening.catch(() => undefined)
    const entry = this.sessions.get(id)
    if (entry) await this.finish(id, entry)
    else await this.closing.get(id)
    return !!entry
  }
  async closeAll() {
    const ids = new Set([...this.opening.keys(), ...this.sessions.keys(), ...this.closing.keys()])
    await Promise.all([...ids].map((id) => this.close(id)))
    // 退出或切换账号时清掉本次会话的提示。待上传文件由同步服务保留。
    for (const [id, phase] of this.phases) if (phase === 'retry') this.setPhase(id, undefined)
  }
  /** 服务端已清理快照，旧待传版本不再有效。不能清掉并发启动中的新状态。 */
  clearSyncRetry(id: string) {
    if (this.phases.get(id) === 'retry') this.setPhase(id, undefined)
  }
  /** 配置自己的数据目录；没有时报错。 */
  private async dataDir(id: string) {
    const owner = await this.owner()
    if (!owner) throw new Error('请先登录')
    const profile = await this.settings.fingerprint(owner, id)
    if (!profile) throw new Error('配置不存在或已删除，请刷新列表')
    return this.settings.fingerprintDataDir(owner, profile)
  }
  /** 配置管理的“缓存数据”：直接打开用的数据目录里各类数据的大小和更新时间。 */
  async cacheUsage(id: string) {
    return fingerprintCacheUsage(await this.dataDir(id))
  }
  /** 清空一类数据。浏览器开着时拒绝。 */
  async clearCache(id: string, type: FingerprintCacheType) {
    const dir = await this.dataDir(id)
    if (this.sessions.has(id) || this.opening.has(id) || this.closing.has(id))
      throw new Error('此配置的浏览器正在运行，请停止后再清空')
    await withClosedBrowserProfiles([dir], async () => {
      if (await fingerprintDataInUse(dir)) throw new Error('此配置的浏览器正在运行，请停止后再清空')
      await clearFingerprintCache(dir, type)
    })
  }
  /** 删除指纹之后：删掉它自己的数据目录。 */
  async removeData(owner: string, id: string) {
    await this.close(id)
    await this.settings.removeData(owner, id)
    this.setPhase(id, undefined)
  }
  private setPhase(id: string, phase: Phase | undefined) {
    if (this.phases.get(id) === phase) return
    if (phase) this.phases.set(id, phase)
    else this.phases.delete(id)
    for (const listener of this.activityListeners) listener()
  }
  /** 页面重连时直接拿到当前进度，慢订阅只读最新状态。 */
  async *watch(signal?: AbortSignal): AsyncGenerator<FingerprintBrowserActivity[]> {
    let dirty = true
    let wake: (() => void) | undefined
    const listener = () => {
      dirty = true
      wake?.()
    }
    const abort = () => wake?.()
    this.activityListeners.add(listener)
    signal?.addEventListener('abort', abort)
    try {
      while (!signal?.aborted) {
        if (dirty) {
          dirty = false
          yield Array.from(this.phases, ([id, phase]) => {
            const entry = phase === 'running' ? this.sessions.get(id) : undefined
            return entry?.mirrorable && entry.owner === this.mirrorOwner ? { id, phase, mirrorName: entry.name } : { id, phase }
          })
          continue
        }
        await new Promise<void>((resolve) => (wake = resolve))
        wake = undefined
      }
    } finally {
      this.activityListeners.delete(listener)
      signal?.removeEventListener('abort', abort)
    }
  }
}
