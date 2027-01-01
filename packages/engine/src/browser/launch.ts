import path from 'node:path'
import type { FingerprintConfig, FingerprintGpu, SnapshotCookie } from '@solipaw/contracts'
import { chromium, firefox, type BrowserContext, type Page } from 'playwright-core'
import { planCookieUpdate, readBrowserCookies, UnsupportedCookiePartition, writeCookieUpdate, type ProfileCookies } from './cookies.js'
import { browserChildEnvironment, fingerprintEnvironment, fingerprintFailure, kernelFingerprintConfig, withEnvironmentFile } from './fingerprint.js'
import { firefoxStartupPreferences } from './firefox-startup.js'
import { payloadSha256, serializePayload } from './attestation.js'

export type CookieReadResult = SnapshotCookie[] | 'partition' | 'read'

/** One configuration snapshot, prepared under the profile lock before the browser process starts. */
export interface BrowserSync {
  cookies?: readonly SnapshotCookie[]
  initialCookieId?: string
  noteCookies?(result: CookieReadResult): void
  /** Commit the downloaded revision after all startup checks succeeded. */
  ready(): Promise<void>
  /** Save after browser exit and before releasing the configuration. */
  finish(): Promise<void>
}

export type LaunchKeyProvider = (input: { hostId: string; payloadSha256: string; profileId: string }) =>
  Promise<{ key: string; loopback?: { https: boolean; port: string; publicKey: string } }>

export interface BrowserLaunch {
  requestLaunchKey?: LaunchKeyProvider
  kind: 'builtin'
  resolveWidevine?: () => Promise<string | undefined>
  executablePath: string
  userDataDir: string
  profileId: string
  fingerprint: FingerprintConfig
  /** The GPU catalog (database, via the server), only needed when the configuration claims another system. */
  gpus?: readonly FingerprintGpu[]
  /** Additional switches allowed by the fingerprint configuration. */
  launchArgs?: readonly string[]
  /** Unpacked extension directories (the desktop's extension store), loaded with `--load-extension`. */
  extensions?: readonly string[]
  proxyPassword?: string
  /** The profile's pasted cookies, written once per data directory and version before the first page. */
  cookies?: ProfileCookies
  /**
   * Called once when the session is over: closed, the browser exited on its own, or it failed to open. The desktop
   * releases what it took for this launch (a configuration's lease, docs/fingerprint-storage-design.md).
   */
  onClosed?: () => void
  /** Runs after the previous browser has closed and finished saving its snapshot. */
  prepareSync?: () => Promise<BrowserSync>
  /** Only after the context, its cookies and other startup prerequisites have succeeded. */
  onReady?: (skippedRestore: boolean) => Promise<void>
  restoreSession?: boolean
  /** Load ordinary, unselected tabs on demand when restoring a local Firefox session. */
  firefoxRestoreOnDemand?: boolean
  /** machineHash（host 绑定）；算不出时为空串。启动校验票据绑定它。 */
  hostId?: string
  /** Configuration tickets for Firefox and Chromium releases without online authorization. */
  requestTicket?: (input: {
    payloadStr: string
    psha: string
    profileId: string
    hostId: string
  }) => Promise<string>
}

export interface BrowserSession {
  context: BrowserContext
  skippedRestore?: boolean
  page(): Promise<Page>
  close(): Promise<void>
}

export class ProfileBusyError extends Error {
  override name = 'ProfileBusyError'
  constructor() {
    super('此浏览器的数据目录正在使用中')
  }
}

const held = new Set<string>()

/** Reserve closed profiles while their local data is being modified. */
export async function withClosedBrowserProfiles<T>(directories: readonly string[], action: () => Promise<T>): Promise<T> {
  const keys = directories.map(directory => `builtin:${directory}`)
  if (keys.some(key => held.has(key))) throw new ProfileBusyError()
  for (const key of keys) held.add(key)
  try {
    return await action()
  } finally {
    for (const key of keys) held.delete(key)
  }
}

function profileKey(launch: BrowserLaunch): string {
  return `builtin:${launch.userDataDir}`
}

/** The configuration decides language and time zone: Playwright's `locale` would override it over CDP. */
async function launchBuiltin(
  launch: BrowserLaunch,
  kernel: Awaited<ReturnType<typeof kernelFingerprintConfig>>,
  updatingBeforeRestore: boolean
) {
  const deferredStartup = updatingBeforeRestore && (kernel.engine === 'gecko' ? kernel.bidiStartup : kernel.deferredStartup)
  const restore = launch.restoreSession && (!updatingBeforeRestore || deferredStartup)
  const environment = fingerprintEnvironment(kernel.config, launch.profileId, launch.proxyPassword, kernel.engine)
  const payloadStr = serializePayload(environment)
  const hostId = launch.hostId ?? ''
  const online = kernel.engine === 'chromium' && kernel.onlineLease
  const ticket = !online && launch.requestTicket
    ? await launch.requestTicket({ payloadStr, psha: payloadSha256(payloadStr), profileId: launch.profileId, hostId })
    : undefined
  const env = browserChildEnvironment()
  if (kernel.engine === 'gecko') {
    if (launch.requestTicket && !ticket)
      throw new Error('缺少 Firefox 启动票据')
    const context = await withEnvironmentFile(path.dirname(launch.userDataDir), launch.profileId, payloadStr, ticket, (file) =>
      firefox.launchPersistentContext(launch.userDataDir, {
        channel: 'moz-firefox',
        env,
        executablePath: launch.executablePath,
        headless: false,
        viewport: null,
        acceptDownloads: true,
        timeout: 30_000,
        args: [`--fingerprint-config=${file}`, `--fingerprint-bidi=${deferredStartup ? 'defer' : 'normal'}`],
        firefoxUserPrefs: firefoxStartupPreferences(restore, launch.firefoxRestoreOnDemand),
      }).catch((error: unknown) => {
        throw (error instanceof Error && fingerprintFailure(error.message)) || error
      })
    )
    return { context, deferredStartup, close: () => context.close() }
  }
  const widevine = kernel.widevinePath ? await launch.resolveWidevine?.() : undefined
  // Obtain one short-lived credential after local preparation. Never request
  // a separate ticket, consult its cache or retry with the same credential.
  if (online) {
    const credential = await launch.requestLaunchKey?.({
      hostId, profileId: launch.profileId, payloadSha256: payloadSha256(payloadStr),
    })
    if (!credential) throw new Error('当前内核需要浏览器启动授权')
    env.SOLIBROWSER_KEY = credential.key
    if (credential.loopback) {
      env[credential.loopback.https ? 'SOLIBROWSER_DEV_AUTH_HTTPS_PORT' : 'SOLIBROWSER_DEV_AUTH_PORT'] = credential.loopback.port
      env.SOLIBROWSER_DEV_AUTH_PUBLIC_KEY = credential.loopback.publicKey
    }
  }
  const chromiumTicket = online ? undefined : ticket ?? ''
  const context = await withEnvironmentFile(path.dirname(launch.userDataDir), launch.profileId, payloadStr, chromiumTicket, (file) =>
    chromium
      .launchPersistentContext(launch.userDataDir, {
        executablePath: launch.executablePath,
        headless: false,
        chromiumSandbox: true,
        env,
        acceptDownloads: true,
        timeout: 30_000,
        viewport: null,
        args: [
          `--fingerprint-config=${file}`,
          ...(widevine ? [`--solibrowser-widevine-cdm-path=${widevine}`] : []),
          suppressBadFlagsInfobar,
          disabledFeatures + (launch.extensions?.length ? `,${loadExtensionFeature}` : ''),
          ...kernel.switches,
          ...(restore ? ['--restore-last-session'] : []),
          ...(deferredStartup ? ['--fingerprint-defer-startup'] : []),
          ...windowPlacement(launch, kernel.switches),
          ...extensionArgs(launch),
          ...(launch.launchArgs ?? []),
        ],
        ignoreDefaultArgs: [...new Set([
          '--hide-scrollbars',
          ...extensionDefaults(launch),
          // 恢复上次的标签页时不要 Playwright 自己的空白页：它会和恢复的标签页一起存进会话，每次多一个。
          ...(restore ? ['about:blank'] : []),
        ])],
      })
      .catch((error: unknown) => {
        if (error instanceof Error && env.SOLIBROWSER_KEY && error.message.includes(env.SOLIBROWSER_KEY))
          throw new Error('内核启动失败，请重试')
        throw (error instanceof Error && fingerprintFailure(error.message)) || error
      })
  ).finally(() => {
    // Playwright retains the options object for the lifetime of its browser.
    delete env.SOLIBROWSER_KEY
  })
  return { context, deferredStartup, close: () => context.close() }
}

// Playwright normally waits for the initial page inside launchPersistentContext.
// In deferred mode the browser pipe is ready first and Chromium creates the pages here.
async function resumeStartup(context: BrowserContext, engine: 'gecko' | 'chromium') {
  if (engine === 'gecko') return context.resumeFingerprintStartup()
  const browser = context.browser()
  if (!browser) throw new Error('无法连接内置浏览器以继续启动')
  const control = await browser.newBrowserCDPSession()
  try {
    await control.send('Browser.executeBrowserCommand', { commandId: 'resumeFingerprintStartup' })
  } finally {
    await control.detach()
  }
  // Never create a substitute page while native restore is still attaching targets.
  if (!context.pages().length) await context.waitForEvent('page', { timeout: 30_000 })
}

/**
 * Replaces Playwright's `--disable-features` (the last one wins) with the same list minus MediaRouter. Without
 * MediaRouter the Presentation API answers from another code path (`reconnect()` rejects with "Error joining route: No
 * matching route" instead of "Route not found"), which Fingerprint.com reports as `chromium_automation`. Kernels from
 * 0.25.8 drop it themselves when automation is concealed. ThirdPartyStoragePartitioning stays on as in Chrome: with it
 * off, third-party frames share storage with the first party, which a page can observe.
 */
const disabledFeatures =
  '--disable-features=AvoidUnnecessaryBeforeUnloadCheckSync,DestroyProfileOnBrowserClose,DialMediaRouteProvider,' +
  'GlobalMediaControls,HttpsUpgrades,LensOverlay,PaintHolding,' +
  'BlockOriginHeaderModificationOnRedirect,AvoidCorsURLLoaderRestartOnRedirect,Translate,AutoDeElevate,' +
  'OptimizationHints,NetworkTimeServiceQuerying,AimEnabled,msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion'

/**
 * 指纹配置会带上 `--disable-blink-features=…` 之类 Chromium 视为“不受支持”的开关，启动后窗口顶部会出现
 * “您使用的是不受支持的命令行标记…”信息栏。Chromium 没有单独关掉它的开关（`--disable-infobars` 只管“正受到自动测试软件的控制”），
 * 但带 `--test-type` 启动时不显示这条（ChromeDriver 默认就带它）。网页读不到这个开关。
 */
const suppressBadFlagsInfobar = '--test-type'

/**
 * 有窗口时的起始位置和大小。不指定的话窗口按配置里虚拟屏幕的可用区域摆放和定高，比这台电脑的真实屏幕高；
 * macOS 会把过高的窗口顶到屏幕最上面，标题栏被菜单栏盖住，窗口没法拖动和关闭（只改位置，Y 会被顶回去，X 却能变）。
 * 所以位置和大小一起给：1280×720 加上 (120,160) 的起点，在 1440×900 的屏幕上也放得下。
 * 调用方、手机形态的开窗参数已经给了的那一项不再加。
 */
const windowOrigin = '--window-position=120,160'
const windowDefaultSize = '--window-size=1280,720'
function windowPlacement(launch: BrowserLaunch, switches: readonly string[]): string[] {
  const given = [...switches, ...(launch.launchArgs ?? [])]
  const has = (name: string) => given.some((arg) => arg.startsWith(name))
  return [...(has('--window-position') ? [] : [windowOrigin]), ...(has('--window-size') ? [] : [windowDefaultSize])]
}

/**
 * Extensions: Playwright starts Chromium with `--disable-extensions` (and without component extensions that keep a
 * background page); both go when the profile has extensions. Paths are joined with commas, which the desktop's
 * extension store never puts in a directory name. Branded Chrome 137+ ignores `--load-extension` unless the feature
 * below is disabled; the kernel and Chromium honour it either way.
 */
const loadExtensionFeature = 'DisableLoadExtensionCommandLineSwitch'
function extensionArgs(launch: { extensions?: readonly string[] }): string[] {
  if (!launch.extensions?.length) return []
  const list = launch.extensions.join(',')
  return [`--disable-extensions-except=${list}`, `--load-extension=${list}`]
}
const extensionDefaults = (launch: { extensions?: readonly string[] }) =>
  launch.extensions?.length ? ['--disable-extensions', '--disable-component-extensions-with-background-pages'] : []

export async function openBrowser(launch: BrowserLaunch): Promise<BrowserSession> {
  const key = profileKey(launch)
  if (held.has(key)) {
    launch.onClosed?.()
    throw new ProfileBusyError()
  }
  held.add(key)

  let sync: BrowserSync | undefined
  const release = async () => {
    try {
      await sync?.finish()
    } finally {
      held.delete(key)
      launch.onClosed?.()
    }
  }

  try {
    const kernel = await kernelFingerprintConfig(launch.executablePath, launch.fingerprint, launch.gpus, launch.launchArgs)
    if (kernel.engine === 'gecko') {
      if (!kernel.bidiStartup || kernel.attestation === 'unsupported')
        throw new Error('请更新 Firefox 内核以支持签名和原生会话启动')
      if (kernel.attestation === 'required' && !launch.requestTicket)
        throw new Error('缺少 Firefox 启动票据')
      if (launch.extensions?.length || launch.launchArgs?.length)
        throw new Error('Firefox 不支持 Chromium 的扩展目录或附加启动参数')
    }

    sync = await launch.prepareSync?.()
    const update = await planCookieUpdate(launch.userDataDir, {
      ...(sync?.cookies && { synced: sync.cookies }),
      ...(sync?.initialCookieId && { syncedInitialId: sync.initialCookieId }),
      ...(launch.cookies && { initial: launch.cookies }),
    })
    if (kernel.engine === 'gecko' && update.synced?.some(cookie => cookie.partitionKey))
      throw new UnsupportedCookiePartition('Firefox 无法还原 Chromium 的 Cookie 分区')

    const updatingBeforeRestore = Boolean(launch.restoreSession && (update.synced || update.initial))
    const opened = await launchBuiltin(launch, kernel, updatingBeforeRestore)
    const skippedRestore = updatingBeforeRestore && !opened.deferredStartup
    try {
      const pending = await writeCookieUpdate(opened.context, launch.userDataDir, update)
      try {
        if (opened.deferredStartup) await resumeStartup(opened.context, kernel.engine)
        await pending?.commit()
        await sync?.ready()
      } catch (error) {
        await pending?.rollback()
        throw error
      }
      await launch.onReady?.(skippedRestore)
    } catch (error) {
      await opened.close().catch(() => undefined)
      throw error
    }

    const exportCookies = exporter(opened.context, sync?.noteCookies)
    let closing: Promise<void> | undefined
    let exited = false
    const close = () => {
      closing ??= exportCookies()
        .finally(() => exited ? undefined : opened.close())
        .finally(release)
      return closing
    }
    opened.context.once('close', () => {
      exited = true
      void close().catch(() => undefined)
    })
    return {
      context: opened.context,
      ...(skippedRestore && { skippedRestore }),
      page: async () =>
        opened.context.pages().find((page) => !page.isClosed()) ?? (await opened.context.newPage()),
      close,
    }
  } catch (error) {
    await release().catch(() => undefined)
    throw error
  }
}

/** How often a synchronised configuration's cookies are read while its browser is open. */
const COOKIE_EXPORT_MS = 30_000
/**
 * Reads the cookies for `noteCookies`: on a timer, when the last window closes (on Windows and Linux the browser exits
 * right after, so this is the last chance) and, through the returned function, before a controlled close.
 * Failures replace the last result so a stale reading cannot overwrite the last good snapshot.
 */
function exporter(context: BrowserContext, deliver: BrowserSync['noteCookies']): () => Promise<void> {
  if (!deliver) return async () => undefined
  let closing = false
  let exited = false
  let pending: Promise<void> | undefined
  const read = () => {
    pending ??= readBrowserCookies(context)
      .then(deliver, (error: unknown) => deliver(error instanceof UnsupportedCookiePartition ? 'partition' : 'read'))
      .finally(() => { pending = undefined })
    return pending
  }
  const timer = setInterval(() => void read(), COOKIE_EXPORT_MS)
  timer.unref?.()
  context.once('close', () => {
    exited = true
    clearInterval(timer)
  })
  const watch = (page: Page) =>
    page.once('close', () => {
      if (!closing && !context.pages().some((other) => !other.isClosed())) void read()
    })
  context.pages().forEach(watch)
  context.on('page', watch)
  return async () => {
    closing = true
    clearInterval(timer)
    // Closing the last page may already have triggered this read.
    if (exited || (pending && !context.pages().some((page) => !page.isClosed()))) return pending
    await pending
    if (!exited) await read()
  }
}

export {
  defaultFingerprintConfig,
  describeFingerprintBrowser,
  supportsSharedWidevine,
  FingerprintConfigError,
  forgetFingerprintBrowser,
  loadFingerprintCatalog,
  resolveFingerprintExecutable,
  validateFingerprintConfig,
} from './fingerprint.js'
export { openProxyTunnel, probeProxyExit, probeProxyLatency, probeProxyQuality, proxyHttpGet, type ExitProxy, type ProxyQuality } from './proxy-exit.js'
export { appliedCookieId, PROFILE_COOKIES_MARKER, type ProfileCookies } from './cookies.js'
