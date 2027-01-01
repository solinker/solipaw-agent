import { app, BrowserWindow, dialog, shell } from 'electron'
import { BRAND_NAME, SHORT_NAME } from '../shared/brand'
import { autoUpdater, type Logger, type UpdateInfo } from 'electron-updater'
import type { UpdateState as DesktopUpdateState, UpdateRelease } from '@solipaw/api/desktop/bridge'
import { desktopInstallerUrl, desktopReleaseTargets, type DesktopUpdateFailure } from '@solipaw/contracts/desktop-release'
import { updateDiagnostic } from './update-diagnostics'
import { downloadInstaller, type InstallerChecksum } from './update-installer'
import type { UpdateDecision } from './update-policy'
import type { UpdateInstallMode } from './update-install-mode'

export function startUpdates(options: {
  getWindow: () => BrowserWindow | undefined
  install: () => void
  policy(): Promise<UpdateDecision>
  required(): boolean
  activeBrowsers(): number
  pauseForInstall(): Promise<number | null>
  resumeBrowsers(): void
  onState?: (state: DesktopUpdateState) => void
  /**
   * `manual`（macOS 没有 Developer ID 签名，装不上 electron-updater 的更新）：自己把安装包下到 `downloadsDir()`，
   * 装的时候打开它，由用户拖到“应用程序”。默认 `auto`。两种方式下载后的交互一样：先问是否立即安装，同意才退出。
   */
  installMode?: UpdateInstallMode
  fetch?: (url: string) => Promise<Response>
  downloadsDir?: () => string
  /** 检查、下载或安装失败一次调用一次（上报服务器，灰度时看哪些设备装不上）。`message` 已过滤。 */
  onFailure?: (failure: Omit<DesktopUpdateFailure, 'updateId'>) => void
}) {
  const manualInstall = options.installMode === 'manual' && Boolean(options.fetch && options.downloadsDir)
  if (!app.isPackaged) {
    return {
      check() {
        void dialog.showMessageBox({ message: '开发模式不检查应用更新' })
      },
      refresh() {},
      download() {},
      requestInstall() {},
      applyMandatory() {},
      install: () => false,
    }
  }
  let logSink: Logger | undefined = autoUpdater.logger ?? console
  const log = (level: keyof Logger, values: unknown[]) => {
    logSink?.[level]?.call(logSink, values.map(updateDiagnostic).join(' '))
  }
  const logger: Logger = {
    info: (...values: unknown[]) => log('info', values),
    warn: (...values: unknown[]) => log('warn', values),
    error: (...values: unknown[]) => log('error', values),
    debug: (...values: unknown[]) => log('debug', values),
  }
  autoUpdater.logger = logger
  autoUpdater.autoDownload = !manualInstall
  autoUpdater.autoInstallOnAppQuit = false
  let checking = false
  let downloading = false
  let downloaded = false
  let manualCheck = false
  let lastPercent = -1
  let failureReported = false
  let disposed = false
  /** 发现的新版本；页面的更新按钮显示它的版本号与更新说明。 */
  let release: UpdateRelease | undefined
  /** 手动安装方式：新版本安装包的校验信息，以及下载完成后的文件。 */
  let checksum: (InstallerChecksum & { url: string }) | undefined
  let installer: string | undefined
  let confirming = false
  let target: string | undefined
  let installing = false
  const missing = '当前平台暂时没有可用的更新包，请稍后重试。'
  const offline = '无法获取版本信息，请检查网络后重试。'
  function invalidate() {
    downloaded = false
    installer = undefined
    checksum = undefined
    release = undefined
  }

  const onChecking = () => {
    options.onState?.({ status: 'checking' })
  }
  const showWindow = () => {
    const window = options.getWindow()
    if (window && !window.isDestroyed()) window.show()
    return window && !window.isDestroyed() ? window : undefined
  }
  const onAvailable = (info?: UpdateInfo) => {
    release = info?.version ? updateRelease(info) : undefined
    if (manualInstall) {
      if (!release || release.version !== target) return onError(new Error('更新版本已变更，请重新检查。'))
      const mac = desktopReleaseTargets.find(item => item.platform === 'darwin' && item.arch === process.arch)
      const expected = mac && desktopInstallerUrl(release.version, mac)
      const file = info?.files?.find(({ url }) => url === expected)
      if (!file?.sha512) return onError(new Error('安装包缺少校验信息，请重新检查更新。'))
      checksum = { url: file.url, sha512: file.sha512, ...(file.size ? { size: file.size } : {}) }
      if (manualCheck) showWindow()
      manualCheck = false
      void startDownload(true)
      return
    }
    downloading = true
    failureReported = false
    lastPercent = -1
    options.onState?.({ status: 'downloading', percent: 0, release })
  }
  const onProgress = ({ percent }: { percent: number }) => {
    if (!Number.isFinite(percent)) return
    const rounded = Math.max(0, Math.min(100, Math.floor(percent)))
    if (rounded !== lastPercent) {
      lastPercent = rounded
      options.onState?.({ status: 'downloading', percent: rounded, release })
    }
  }
  const onNotAvailable = () => {
    invalidate()
    if (options.required()) onError(new Error(missing))
    else {
      options.onState?.({ status: 'current' })
      if (manualCheck) void dialog.showMessageBox({ message: '已是最新版本' })
    }
    manualCheck = false
  }
  /** 核对下载目标：普通更新静默就绪；强制更新且无打开的浏览器时自动安装（Windows）或自动打开 DMG 引导替换（未签名 macOS）。 */
  const onDownloaded = (info?: UpdateInfo) => {
    downloading = false
    downloaded = true
    manualCheck = false
    if (info?.version) release = updateRelease(info)
    if (!release || release.version !== target) {
      invalidate()
      options.onState?.({ status: 'error', message: '更新版本已变更，请重新检查。' })
      return
    }
    if (options.required() && options.activeBrowsers() === 0) {
      if (manualInstall) {
        void openMandatoryInstaller()
        return
      }
      options.onState?.({ status: 'downloaded', release })
      void requestInstall(true)
      return
    }
    options.onState?.({ status: 'downloaded', release })
  }
  const onError = (error: unknown) => {
    // The same failure can arrive through both an event and a rejected promise.
    if (disposed || failureReported) return
    failureReported = true
    const failedDuringDownload = downloading
    // Squirrel.Mac reports a failed replacement through the same event after the download finished.
    const phase = failedDuringDownload ? 'download' : downloaded ? 'install' : 'check'
    checking = false
    downloading = false
    downloaded = false
    const message = updateDiagnostic(error instanceof Error ? error.message : error)
    options.onFailure?.({ phase, ...(release ? { version: release.version } : {}), message })
    if (installing) {
      // The core and IPC handlers have already been disposed. Restart only after the user sees the failure.
      void dialog.showMessageBox({ type: 'error', message: '安装更新失败', detail: message, buttons: ['重新打开应用'] })
        .finally(() => { app.relaunch(); app.exit(1) })
      return
    }
    options.onState?.({ status: 'error', message })
    if (!options.required() && manualCheck)
      void dialog.showMessageBox({ type: 'error', message: failedDuringDownload ? '下载更新失败' : '检查更新失败', detail: message })
    manualCheck = false
    logger.error({ message: 'Desktop update failed', error })
  }
  const onCancelled = () => {
    downloading = false
    manualCheck = false
    options.onState?.({ status: 'idle' })
  }
  autoUpdater.on('checking-for-update', onChecking)
  autoUpdater.on('update-available', onAvailable)
  autoUpdater.on('download-progress', onProgress)
  autoUpdater.on('update-not-available', onNotAvailable)
  autoUpdater.on('update-downloaded', onDownloaded)
  autoUpdater.on('update-cancelled', onCancelled)
  autoUpdater.on('error', onError)

  async function check(manual = false) {
    if (disposed || checking || confirming || installing) return
    checking = true
    manualCheck = manual
    failureReported = false
    if (!downloading && !downloaded) onChecking()
    try {
      const decision = await options.policy()
      if (disposed || confirming || installing) return
      if (decision.status === 'offline') {
        if (!downloading && !downloaded) onError(new Error(offline))
        return
      }
      target = decision.status === 'update' ? decision.version : undefined
      if (downloading) return // Completion verifies the current target, even after a withdrawal.
      if (downloaded && release && release.version === target) return
      invalidate()
      if (decision.status === 'current') return onNotAvailable()
      if (decision.status === 'missing') return onError(new Error(missing))
      const result = await autoUpdater.checkForUpdates()
      if (!result && !downloading && !downloaded) {
        if (options.required()) onError(new Error(missing))
        else options.onState?.({ status: 'idle' })
      }
      // checkForUpdates resolves before downloading. The download rejection
      // must be observed separately, even though the library also emits error.
      void result?.downloadPromise?.catch((error: unknown) => {
        onError(error)
      })
    } catch (error) {
      onError(error)
    } finally {
      checking = false
    }
  }

  const timer = setInterval(() => void check(), 6 * 60 * 60 * 1000)
  timer.unref()
  app.once('will-quit', () => {
    disposed = true
    clearInterval(timer)
    autoUpdater.removeListener('checking-for-update', onChecking)
    autoUpdater.removeListener('update-available', onAvailable)
    autoUpdater.removeListener('download-progress', onProgress)
    autoUpdater.removeListener('update-not-available', onNotAvailable)
    autoUpdater.removeListener('update-downloaded', onDownloaded)
    autoUpdater.removeListener('update-cancelled', onCancelled)
    autoUpdater.removeListener('error', onError)
    // In-flight downloads can still reject after quit; never restore an unfiltered logger.
    if (autoUpdater.logger === logger) autoUpdater.logger = null
    logSink = undefined
  })
  void check()

  /** 手动安装方式（未签名 macOS）：后台静默下载 DMG 至更新缓存目录并校验，进度和完成走同一状态机。 */
  async function startDownload(fromCheck = false) {
    if (disposed || !manualInstall || !release || !checksum || release.version !== target || (!fromCheck && checking) || downloading || downloaded) return
    const { version } = release
    downloading = true
    failureReported = false
    lastPercent = -1
    options.onState?.({ status: 'downloading', percent: 0, release })
    try {
      installer = await downloadInstaller({
        url: checksum.url,
        directory: options.downloadsDir!(),
        fallbackName: `Solipaw-${version}-${process.arch}.dmg`,
        extension: '.dmg',
        fetch: options.fetch!,
        expected: checksum,
        onVerifying: () => { if (!disposed) options.onState?.({ status: 'verifying', release }) },
        onProgress: (percent) => {
          if (!disposed && percent !== lastPercent) {
            lastPercent = percent
            if (percent < 100) options.onState?.({ status: 'downloading', percent, release })
          }
        },
      })
      if (!disposed) onDownloaded()
    } catch (error) {
      onError(error)
    }
  }

  /** 强制更新且为未签名 macOS：复核策略后自动打开 DMG，保持面板展示拖拽替换指引而不立即闪退。 */
  async function openMandatoryInstaller() {
    if (disposed || !manualInstall || !downloaded || !release || confirming || installing) return
    confirming = true
    const version = release.version
    try {
      options.onState?.({ status: 'verifying', release })
      const decision = await options.policy()
      if (disposed || !downloaded) return
      if (decision.status !== 'update' || decision.version !== version) {
        invalidate()
        const message = decision.status === 'offline' ? offline : '更新版本已变更，请重新检查。'
        options.onState?.({ status: 'error', message })
        return
      }
      const failure = installer ? await shell.openPath(installer) : '安装包不存在'
      if (disposed) return
      if (failure) {
        downloaded = false
        installer = undefined
        options.onState?.({ status: 'error', message: `无法打开安装包：${failure}` })
        return
      }
      options.onState?.({ status: 'downloaded', release })
    } catch (error) {
      onError(error)
    } finally {
      confirming = false
    }
  }

  /** Always revalidate after consent. The downloaded package may have been withdrawn. */
  async function requestInstall(confirmed = false) {
    if (disposed || !downloaded || !release || confirming || installing) return
    if (options.required() && manualInstall) {
      if (options.activeBrowsers() > 0) return
      await openMandatoryInstaller()
      return
    }
    confirming = true
    const version = release.version
    let paused = false
    try {
      const mandatory = options.required()
      const running = options.activeBrowsers()
      if (mandatory && running) return
      if ((!confirmed && !mandatory) || running) {
        const window = showWindow()
        const message = {
          type: 'question' as const, message: `安装新版本 ${version}`,
          detail: (running ? `当前有 ${running} 个打开的浏览器，安装会关闭这些浏览器。\n` : '') + (manualInstall
            ? `将打开安装包并退出 ${SHORT_NAME}。请将 ${BRAND_NAME} 拖入“应用程序”文件夹。`
            : `安装更新需要重启 ${SHORT_NAME}。`),
          buttons: ['稍后', running ? '关闭浏览器并安装' : '立即安装'], defaultId: running ? 0 : 1, cancelId: 0,
        }
        const { response } = await (window ? dialog.showMessageBox(window, message) : dialog.showMessageBox(message))
        if (disposed || response !== 1) return
      }
      options.onState?.({ status: 'verifying', release })
      const decision = await options.policy()
      if (disposed || !downloaded) return
      if (decision.status !== 'update' || decision.version !== version) {
        invalidate()
        const message = decision.status === 'offline' ? offline : '更新版本已变更，请重新检查。'
        options.onState?.({ status: 'error', message })
        if (!options.required()) void dialog.showMessageBox({ type: 'warning', message })
        return
      }
      paused = !options.required()
      const active = paused ? await options.pauseForInstall() : options.activeBrowsers()
      if (disposed || !downloaded) return
      if (active === null || active > running || (options.required() && active)) {
        options.onState?.({ status: 'downloaded', release })
        if (!options.required()) void dialog.showMessageBox({ message: active === null
          ? '暂时无法确认浏览器状态，请稍后重试。' : '有新的浏览器已启动，请确认后重新安装。' })
        return
      }
      if (manualInstall) {
        const failure = installer ? await shell.openPath(installer) : '安装包不存在'
        if (failure) {
          downloaded = false
          installer = undefined
          options.onState?.({ status: 'available', release })
          void dialog.showMessageBox({ type: 'error', message: '无法打开安装包', detail: `${failure}\n请重新下载。` })
          return
        }
      }
      if (disposed) return
      installing = true
      options.onState?.({ status: 'installing', release })
      options.install()
    } catch (error) {
      onError(error)
    } finally {
      if (paused && !installing) options.resumeBrowsers()
      confirming = false
    }
  }

  return {
    check: () => void check(true),
    refresh: () => void check(),
    /** 手动安装方式（`available`）：手动重试下载安装包；正常检测会自动静默下载。 */
    download: () => void startDownload(false),
    /** 已下载：普通更新询问后安装；强制更新自动执行安装或重新打开 DMG。 */
    requestInstall: (confirmed = false) => void requestInstall(confirmed),
    /** 打开的浏览器排空后进入强制更新面板时，若更新包已提前下完则立即自动安装或打开 DMG。 */
    applyMandatory() {
      if (disposed || !downloaded || !options.required() || options.activeBrowsers() > 0) return
      if (manualInstall) void openMandatoryInstaller()
      else void requestInstall(true)
    },
    install() {
      if (disposed || !downloaded || !installing) return false
      // 手动安装方式：安装包已打开，退出后用户自己拖拽。
      if (manualInstall) return false
      try {
        autoUpdater.quitAndInstall(false, true)
      } catch (error) {
        onError(error)
      }
      // The updater or its failure dialog now owns process termination.
      return true
    },
  }
}

/** 更新清单里的版本、日期与更新说明。说明可能是 HTML（GitHub 发布）或多个版本的列表，统一成纯文本。 */
export function updateRelease(info: Pick<UpdateInfo, 'version' | 'releaseDate' | 'releaseNotes'>): UpdateRelease {
  const notes = typeof info.releaseNotes === 'string'
    ? plainNotes(info.releaseNotes)
    : info.releaseNotes?.map((item) => [item.version, plainNotes(item.note ?? '').trim()].filter(Boolean).join('\n')).join('\n\n')
  return { version: info.version, ...(info.releaseDate ? { date: info.releaseDate } : {}), ...(notes?.trim() ? { notes: notes.trim().slice(0, 16_000) } : {}) }
}

function plainNotes(text: string) {
  if (!/<[a-z][^>]*>/i.test(text)) return text
  return text
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<\/(p|li|h[1-6]|div)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
}
