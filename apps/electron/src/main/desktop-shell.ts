import type { BrowserWindow, IpcMain, IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { ABOUT_NAME } from '../shared/brand'
import { isAppearanceMode, isShellCommand, type NotificationResult, type PickPathsOptions, type ShellState, type UpdateState } from '@solipaw/api/desktop/bridge'
import { IPC } from '../shared/channels'
import type { AppearanceController } from './appearance'
import type { BackgroundController } from './background'

/**
 * 页面可调用的窗口、外观与更新操作。每次调用都核对发送方是当前受信任应用窗口的主框架，且页面是工作台来源或
 * 打包的本地页；Core 连接仅授予主窗口。
 */
export function registerDesktopShell(options: {
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler' | 'on' | 'removeAllListeners'>
  getWindows(): BrowserWindow[]
  getCoreWindow(): BrowserWindow | undefined
  isAppPage(url: string): boolean
  version: string
  contractVersion: number
  platform: ShellState['platform']
  arch: string
  appearance: Pick<AppearanceController, 'mode' | 'set' | 'preferences' | 'save'>
  /** 阻止休眠、关闭窗口时的做法（设置 → 常规）。 */
  background: Pick<BackgroundController, 'settings' | 'set'>
  quit(): void
  checkForUpdates(): void
  /** 页面更新按钮的主操作：已下载的版本询问是否立即安装，还没下载的（`available`，macOS 手动安装方式）开始下载。 */
  installUpdate(confirmed?: boolean): void
  networkRestored(): void
  downloadInstaller(): Promise<void>
  openLogs(): Promise<void>
  testNotification(body: string): Promise<NotificationResult>
  openNotificationSettings(): Promise<void>
  writeClipboard(text: string): void
  /** 把应用切到前台（用户在另一个应用的浏览器窗口里）。 */
  focusApp(): void
  /** 兜底页的“重试”：重新加载工作台。 */
  retry(): void
  /** 系统的选择文件对话框，取消时返回 null。 */
  pickFile(window: BrowserWindow): Promise<string | null>
  /** 系统的选择文件夹对话框，取消时返回 null。 */
  pickFolder(window: BrowserWindow): Promise<string | null>
  /** 多选文件（只列 `filters` 里的扩展名）或多选文件夹，取消时返回空数组。 */
  pickPaths(window: BrowserWindow, options: PickPathsOptions): Promise<string[]>
  connectCore(window: BrowserWindow): void
  /** 页面捕获的错误（错误边界、未处理的异常）：写进日志。 */
  reportError(report: unknown): void
  /** 清掉客户端窗口自己的缓存（设置 → 存储空间），登录状态和页面数据留着。 */
  clearCache(): Promise<void>
}) {
  let update: UpdateState = { status: 'idle' }
  const assertSender = (event: IpcMainEvent | IpcMainInvokeEvent) => {
    const window = options.getWindows().find((candidate) => !candidate.isDestroyed() && event.sender === candidate.webContents)
    if (
      !window ||
      event.senderFrame !== window.webContents.mainFrame ||
      !options.isAppPage(event.senderFrame.url)
    )
      throw new Error('当前页面没有桌面操作权限')
    return window
  }
  const state = (window: BrowserWindow): ShellState => ({
    version: options.version,
    contractVersion: options.contractVersion,
    platform: options.platform,
    arch: options.arch,
    fullscreen: window.isFullScreen(),
    update: { ...update },
  })
  const publish = () => {
    for (const window of options.getWindows()) {
      if (!window.isDestroyed() && options.isAppPage(window.webContents.getURL()))
        window.webContents.send(IPC.shellUpdated, state(window))
    }
  }
  options.ipcMain.handle(IPC.shellGet, (event) => state(assertSender(event)))
  options.ipcMain.handle(IPC.shellExecute, async (event, command: unknown) => {
    const window = assertSender(event)
    if (!isShellCommand(command)) throw new Error('不支持的操作')
    switch (command) {
      case 'minimize': window.minimize(); return
      case 'toggle-maximize':
        if (window.isMaximized()) window.unmaximize()
        else window.maximize()
        return
      case 'close': window.close(); return
      case 'toggle-fullscreen': window.setFullScreen(!window.isFullScreen()); return
      case 'focus':
        if (window.isMinimized()) window.restore()
        window.show()
        options.focusApp()
        window.focus()
        return
      case 'check-updates': options.checkForUpdates(); return
      case 'install-update': options.installUpdate(true); return
      case 'network-restored': options.networkRestored(); return
      case 'download-installer': return options.downloadInstaller()
      case 'open-logs': await options.openLogs(); return
      case 'open-notification-settings': await options.openNotificationSettings(); return
      case 'copy-version':
        options.writeClipboard(`${ABOUT_NAME} ${options.version}\n${options.platform} · ${options.arch}`)
        return
      case 'quit': options.quit(); return
      case 'retry': options.retry(); return
    }
  })
  options.ipcMain.handle(IPC.appearanceRead, (event) => {
    assertSender(event)
    return options.appearance.preferences
  })
  options.ipcMain.handle(IPC.appearanceSave, (event, value: unknown) => {
    assertSender(event)
    return options.appearance.save(value)
  })
  options.ipcMain.handle(IPC.appearanceGet, (event) => {
    assertSender(event)
    return options.appearance.mode
  })
  options.ipcMain.handle(IPC.appearanceSet, (event, mode: unknown) => {
    assertSender(event)
    if (!isAppearanceMode(mode)) throw new Error('不支持的外观')
    return options.appearance.set(mode)
  })
  options.ipcMain.handle(IPC.backgroundGet, (event) => {
    assertSender(event)
    return options.background.settings
  })
  options.ipcMain.handle(IPC.backgroundSet, (event, patch: unknown) => {
    assertSender(event)
    return options.background.set(patch)
  })
  options.ipcMain.handle(IPC.pickFile, (event) => options.pickFile(assertSender(event)))
  options.ipcMain.handle(IPC.pickFolder, (event) => options.pickFolder(assertSender(event)))
  options.ipcMain.handle(IPC.pickPaths, (event, input: unknown) => options.pickPaths(assertSender(event), pickPathsOptions(input)))
  options.ipcMain.handle(IPC.testNotification, (event, body: unknown) => {
    assertSender(event)
    if (typeof body !== 'string' || !body.trim() || body.length > 400) throw new Error('通知内容无效')
    return options.testNotification(body)
  })
  options.ipcMain.handle(IPC.clearCache, (event) => {
    assertSender(event)
    return options.clearCache()
  })
  options.ipcMain.on(IPC.reportError, (event, report: unknown) => {
    try {
      assertSender(event)
      options.reportError(report)
    } catch {
      // 其他页面的报告直接忽略。
    }
  })
  options.ipcMain.on(IPC.coreConnect, (event) => {
    try {
      const window = assertSender(event)
      if (window !== options.getCoreWindow()) return
      options.connectCore(window)
    } catch {
      // 其他页面的连接请求直接忽略。
    }
  })
  return {
    attachWindow(window: BrowserWindow) {
      window.on('enter-full-screen', publish)
      window.on('leave-full-screen', publish)
    },
    setUpdateState(next: UpdateState) {
      update = { ...next }
      publish()
    },
    dispose() {
      for (const channel of [IPC.shellGet, IPC.shellExecute, IPC.appearanceGet, IPC.appearanceSet, IPC.appearanceRead, IPC.appearanceSave, IPC.backgroundGet, IPC.backgroundSet, IPC.pickFile, IPC.pickFolder, IPC.pickPaths,
        IPC.testNotification, IPC.clearCache])
        options.ipcMain.removeHandler(channel)
      options.ipcMain.removeAllListeners(IPC.coreConnect)
      options.ipcMain.removeAllListeners(IPC.reportError)
    },
  }
}

/** 页面给的选择框参数只认这两种形状；筛选最多 5 组、每组 10 个扩展名（字母数字）。 */
function pickPathsOptions(input: unknown): PickPathsOptions {
  const { kind, filters } = (input ?? {}) as { kind?: unknown; filters?: unknown }
  if (kind === 'folders') return { kind }
  if (kind !== 'files') throw new Error('invalid picker kind')
  if (filters === undefined) return { kind }
  const valid = Array.isArray(filters) && filters.length <= 5 && filters.every((filter: unknown) => {
    const { name, extensions } = (filter ?? {}) as { name?: unknown; extensions?: unknown }
    return typeof name === 'string' && name.length <= 60 && Array.isArray(extensions) && extensions.length <= 10 &&
      extensions.every((extension) => typeof extension === 'string' && /^[A-Za-z0-9*]{1,10}$/.test(extension))
  })
  if (!valid) throw new Error('invalid picker filters')
  return { kind, filters: filters as { name: string; extensions: string[] }[] }
}
