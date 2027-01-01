import {
  app, BrowserWindow, clipboard, dialog, ipcMain, Menu, MessageChannelMain, nativeTheme, net, Notification,
  powerMonitor, powerSaveBlocker, safeStorage, session, shell, utilityProcess, type MessagePortMain,
} from 'electron'
import {
  DESKTOP_CONTRACT_VERSION, WORKBENCH_HOME, desktopUpdateAction, workbenchPaths, type UpdateState, type WorkbenchRoute,
} from '@solipaw/api/desktop/bridge'
import { DESKTOP_SCHEME, parseDesktopCallback } from '@solipaw/contracts'
import { appearanceCookie } from '@solipaw/contracts/appearance-preferences'
import path from 'node:path'
import { ABOUT_NAME, BRAND_NAME, DATA_DIRECTORY } from '../shared/brand'
import { IPC } from '../shared/channels'
import type { CoreConfig } from '../shared/core-protocol'
import { AppearanceController } from './appearance'
import { AppearanceStore } from './appearance-store'
import { BackgroundController, BackgroundStore } from './background'
import { CoreHost, type UtilityProcessLike } from './core-host'
import { registerDesktopShell } from './desktop-shell'
import { chooseKernelFile } from './local-kernel'
import { desktopIconPath } from './icons'
import { loadLocalKey } from './keyring'
import { createClientErrorLog } from './client-error-log'
import { createLogger } from './logger'
import { createKernelProgress } from './kernel-progress'
import { createNotifier, notificationSettings } from './notifications'
import { corePortTarget, isAppPage, isAuthPage, isOpenRouterAuthorization, isWorkbenchPage, parseServerOrigin, type PageLocation } from './security'
import { createAppTray } from './tray'
import { appMenuTemplate, type MenuActions } from './tray-menu'
import { readUpdateId, reportUpdateFailure } from './update-id'
import { updateInstallMode } from './update-install-mode'
import { startUpdates } from './updates'
import { createUpdatePolicy } from './update-policy'
import { DesktopAdmission } from './admission'
import { StartupWindowCoordinator } from './startup-window'
import {
  applySplashColors, applyWindowColors, createMainWindow, createSplashWindow, PARTITION,
  resizeSplashWindow, startupURL,
} from './window'
import { registerRendererScheme, serveRenderer, workbenchURL } from './workbench'

declare const __SOLIPAW_SERVER_URL__: string

// 开发模式的用户数据与安装版隔离，放在仓库的 .local-data 下（已被 git 忽略）；安装版固定在 DATA_DIRECTORY，不随显示名变。
if (!app.commandLine.hasSwitch('user-data-dir'))
  app.setPath('userData', app.isPackaged
    ? path.join(app.getPath('appData'), DATA_DIRECTORY)
    : path.resolve(__dirname, '../../../../.local-data/desktop'))

const server = parseServerOrigin((!app.isPackaged && process.env.SOLIPAW_WEB_URL) || __SOLIPAW_SERVER_URL__, app.isPackaged)
registerRendererScheme()
const location: PageLocation = {
  server,
  devServer: app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL,
}

const platform = process.platform as 'darwin' | 'win32' | 'linux'
// Windows 用安装包开始菜单快捷方式上的 appId 归属通知（electron-builder.config.cjs）。
if (platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'com.solipaw.solipaw' : process.execPath)
const log = createLogger(app.getPath('logs'))
const logClientError = createClientErrorLog(log)
/** 灰度分组用的更新 ID：在 electron-updater 第一次检查之前确保 `.updaterId` 存在，core 登记设备时带上同一个。 */
const updateId = readUpdateId(app.getPath('userData'))

let quitting = false
let choosingKernel = false
let shutdown: Promise<void> | undefined
/** 启动流程建好首个窗口前为 false。macOS 冷启动时 open-url 会早于 ready 到达，这之前不能建 BrowserWindow。 */
let started = false
let localKey: string | null = null
let tray: ReturnType<typeof createAppTray> | undefined
let updates: ReturnType<typeof startUpdates> | undefined
let transfer: UpdateState = { status: app.isPackaged ? 'checking' : 'idle' }
let update: UpdateState = { status: 'checking', gate: { status: 'checking' } }
let coreStarted = false
let activeBrowsers = 0
let manualInstall = false
let stoppingCore: Promise<void> | undefined
let retryPolicy: ReturnType<typeof setTimeout> | undefined
const policy = createUpdatePolicy({
  server, directory: app.getPath('userData'), platform, arch: process.arch, version: app.getVersion(),
  contract: DESKTOP_CONTRACT_VERSION, updateId, fetch: (url, init) => net.fetch(url, init),
  onAdmission: next => {
    // 没有网络时仍可使用本地工作台。明确的强制更新策略和已缓存的最低版本继续有效。
    if (!quitting) admission.apply(next.status === 'unavailable' ? { status: 'allowed' } : next)
  },
  onCacheError: () => log('warn', 'update.policy_cache_failed'),
})

const admission = new DesktopAdmission({
  changed: publishUpdate,
  enter() {
    if (stoppingCore) {
      app.relaunch()
      void quit()
      return
    }
    void enterWorkbench()
  },
  restrict(blocked) { coreHost.post({ type: 'updateAdmission', blocked }) },
  block() {
    if (!quitting) windowFlow.returnToSplash('expanded')
    stoppingCore = coreHost.stop()
    updates?.applyMandatory()
  },
})

async function refreshPolicy() {
  const decision = await policy.refresh()
  clearTimeout(retryPolicy)
  if (!quitting && decision.status === 'offline') {
    retryPolicy = setTimeout(() => updates?.refresh(), 30_000)
    retryPolicy.unref()
  }
  return decision
}

const appearance = new AppearanceController({
  store: new AppearanceStore(app.getPath('userData')),
  nativeTheme,
  publish(colors) {
    if (windowFlow.mainWindow) applyWindowColors(windowFlow.mainWindow, colors)
    if (windowFlow.splashWindow) applySplashColors(windowFlow.splashWindow, colors)
  },
})

const background = new BackgroundController({ store: new BackgroundStore(app.getPath('userData')), powerSaveBlocker })
/** 关闭询问框开着时再点关闭不重复弹。 */
let askingClose = false

function setDevDockIcon() {
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(desktopIconPath('app.png'))
}

const windowFlow = new StartupWindowCoordinator<BrowserWindow, BrowserWindow>({
  createSplash(layout) {
    setDevDockIcon()
    const window = createSplashWindow({ layout, location, colors: appearance.colors, onLog: log })
    void window.loadURL(startupURL(location, appearance.preferences)).catch(error => log('warn', 'update.page_failed', error))
    return window
  },
  resizeSplash: resizeSplashWindow,
  createMain({ showOnReady }) {
    setDevDockIcon()
    const window = createMainWindow({
      location,
      colors: appearance.colors,
      showOnReady,
      onLog: log,
    })
    desktopShell.attachWindow(window)
    window.on('close', (event) => {
      if (quitting) return
      event.preventDefault()
      void closeWindow(window)
    })
    window.on('focus', () => {
      if (!coreStarted || !admission.canUseWorkbench) return
      coreHost.post({ type: 'wake' })
    })
    return window
  },
  isMainDestination: (url) => isWorkbenchPage(url, location),
  onSplashClose: () => { if (!quitting) void quit() },
})

function showWindow() {
  // 启动流程结束时会自己建窗口；更早到达的回调只需交给 core（会排队）。
  if (!started || quitting) return
  if (windowFlow.showActiveWindow(admission.canUseWorkbench) === 'created-main') openWorkbench()
}

// 原生托盘和应用菜单复用 Renderer 路由，保持工作台及编辑草稿挂载。
function navigateTo(path: string) {
  const window = windowFlow.mainWindow
  if (windowFlow.currentPhase !== 'main' || !coreStarted || !admission.canUseWorkbench || !window) return
  if (isWorkbenchPage(window.webContents.getURL(), location)) window.webContents.send(IPC.navigate, path)
}
const navigate = (route: WorkbenchRoute) => navigateTo(workbenchPaths[route])

const notify = createNotifier({
  supported: () => Notification.isSupported(),
  create: (title, body) => new Notification({ title, body }),
  openWindow: showWindow,
})

const showKernelState = createKernelProgress({
  window: () => windowFlow.visibleWindow,
  notify: (title, body) => void notify(title, body),
})

const coreHost = new CoreHost<MessagePortMain>({
  fork: () =>
    utilityProcess.fork(path.join(__dirname, 'core.js'), [], { serviceName: 'solipaw-core', stdio: 'ignore' }) as unknown as UtilityProcessLike,
  config: (): CoreConfig => ({
    version: app.getVersion(),
    development: !app.isPackaged,
    updateBlocked: admission.restricted,
    platform,
    arch: process.arch,
    dataDirectory: app.getPath('userData'),
    logsDirectory: app.getPath('logs'),
    serverOrigin: server.origin,
    localKey,
    updateId,
  }),
  createChannel: () => new MessageChannelMain(),
  onMessage(message) {
    if (message.type === 'activity') {
      activeBrowsers = message.count
      tray?.setActiveBrowsers(activeBrowsers)
      admission.browsers(message.blocked, activeBrowsers)
      publishUpdate()
    } else if (message.type === 'notify') void notify(message.title, message.body)
    else if (message.type === 'revealPath') shell.showItemInFolder(message.path)
    else if (message.type === 'kernelState') showKernelState(message)
    else if (message.type === 'chooseKernelFile') {
      const window = windowFlow.mainWindow
      const active = () => Boolean(window && window === windowFlow.mainWindow && !window.isDestroyed() &&
        admission.canUseWorkbench && !quitting && isWorkbenchPage(window.webContents.getURL(), location))
      const reply = (selection: string | null) => coreHost.post({ type: 'kernelFile', id: message.id, selection })
      if (!choosingKernel && window?.isFocused() && !app.isPackaged) {
        choosingKernel = true
        void chooseKernelFile(dialog, window, active, message.family)
          .then(reply, () => reply(null))
          .finally(() => { choosingKernel = false })
      } else reply(null)
    }
    else if (message.type === 'openExternal') {
      if (isAuthPage(message.url, server) || isOpenRouterAuthorization(message.url)) void shell.openExternal(message.url)
      else log('warn', 'core.open_external_denied')
    } else if (message.type === 'log') log(message.level, `core.${message.event}`, message.detail)
  },
  onRestart() {
    // core 重启后旧端口已失效，给当前窗口发一个新的。
    const window = windowFlow.mainWindow
    if (window) connectCore(window)
  },
  onExit(code) {
    if (!quitting) log('error', 'core.exited', `code ${code}`)
  },
})

/** `solipaw://` 回调：浏览器里的登录步骤已完成、网页交来的登录（macOS open-url，Windows 第二个实例的命令行参数）。 */
function receiveCallback(url: string) {
  if (!parseDesktopCallback(url)) return false
  coreHost.post({ type: 'desktopCallback', url })
  showWindow()
  return true
}

/** core 端口只交给工作台来源或打包的兜底页（postMessage 的目标 origin 固定）。 */
function connectCore(window: BrowserWindow) {
  if (!admission.canUseWorkbench) return
  coreHost.connect((port) => {
    const target = !admission.canUseWorkbench || window.isDestroyed() ? null : corePortTarget(window.webContents.mainFrame.url, location)
    if (target === null) port.close()
    else window.webContents.postMessage(IPC.corePort, target, [port])
  })
}

const openLogs = async () => {
  const error = await shell.openPath(app.getPath('logs'))
  if (error) log('warn', 'logs.open_failed', error)
}

const desktopShell = registerDesktopShell({
  ipcMain,
  getWindows: () => windowFlow.windows,
  getCoreWindow: () => windowFlow.mainWindow,
  isAppPage: (url) => isAppPage(url, location),
  version: app.getVersion(),
  contractVersion: DESKTOP_CONTRACT_VERSION,
  platform,
  arch: process.arch,
  appearance,
  background,
  quit: () => void quit(),
  checkForUpdates: () => updates?.check(),
  installUpdate: actOnUpdate,
  networkRestored: () => updates?.refresh(),
  downloadInstaller: async () => {
    const decision = await refreshPolicy()
    const url = policy.installerURL()
    if (!quitting && decision.status === 'update' && url) await shell.openExternal(url)
    else if (!quitting) void dialog.showMessageBox({ message: '暂时无法获取安装包，请稍后重试。' })
  },
  openLogs,
  testNotification: (body) => notify(BRAND_NAME, body),
  async openNotificationSettings() {
    const url = notificationSettings[platform]
    if (!url) throw new Error('当前系统没有对应的设置页')
    await shell.openExternal(url)
  },
  // 设置 → 存储空间：工作台会话和默认会话的 HTTP、代码与着色器缓存，以及 Cache Storage；Cookie 和页面数据不动。
  async clearCache() {
    for (const target of [session.fromPartition(PARTITION), session.defaultSession]) {
      await target.clearCache()
      await target.clearCodeCaches({})
      await target.clearStorageData({ storages: ['cachestorage', 'shadercache'] })
    }
    log('info', 'app.cache_cleared')
  },
  writeClipboard: (text) => clipboard.writeText(text),
  focusApp: () => app.focus({ steal: true }),
  retry: () => { if (admission.canUseWorkbench) windowFlow.mainWindow?.reload() },
  async pickFile(window) {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, { properties: ['openFile'] })
    return canceled ? null : (filePaths[0] ?? null)
  },
  async pickFolder(window) {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] })
    return canceled ? null : (filePaths[0] ?? null)
  },
  async pickPaths(window, options) {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, options.kind === 'folders'
      ? { properties: ['openDirectory', 'multiSelections'] }
      : { properties: ['openFile', 'multiSelections'], ...(options.filters ? { filters: options.filters } : {}) })
    return canceled ? [] : filePaths
  },
  connectCore,
  reportError: logClientError,
})

const menuActions: MenuActions = {
  openWindow: showWindow,
  navigate,
  checkForUpdates: () => {
    if (desktopUpdateAction(update).command === 'install-update') actOnUpdate()
    else updates?.check()
  },
  quit: () => void quit(),
}

function renderAppMenu() {
  if (process.platform !== 'darwin') return
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate({
    ...menuActions,
    update,
    openLogs: () => void openLogs(),
    showAbout: () => app.showAboutPanel(),
  })))
}

function actOnUpdate(confirmed = false) {
  if (quitting || admission.state.status === 'draining') return
  if (update.status === 'downloaded') updates?.requestInstall(confirmed)
  else if (update.status === 'available') updates?.download()
}

function publishUpdate() {
  if (quitting) return
  const gate = admission.state
  update = {
    ...transfer, ...(gate.status !== 'allowed' && { gate }),
    ...(activeBrowsers && { activeBrowsers }), ...(manualInstall && { manualInstall }),
  }
  windowFlow.setSplashLayout(gate.status === 'required' || gate.status === 'unavailable' ? 'expanded' : 'compact')
  desktopShell.setUpdateState(update)
  tray?.setUpdateState(update)
  renderAppMenu()
}

function openWorkbench() {
  if (quitting || !admission.canUseWorkbench || !coreStarted) return
  const window = windowFlow.beginHandoff()
  void window.loadURL(workbenchURL(location, WORKBENCH_HOME)).catch((error: unknown) => {
    if (quitting || window.isDestroyed()) return
    log('error', 'workbench.load_failed', error)
    void dialog.showMessageBox({ type: 'error', message: '工作台加载失败', buttons: ['重试', '退出'] })
      .then(({ response }) => response === 0 ? openWorkbench() : void quit())
  })
}

/**
 * 点窗口关闭按钮：按设置 → 常规的“关闭窗口时”缩小到托盘（已经打开的浏览器继续运行，托盘可重新打开工作台）或退出；
 * 还没选过时弹询问框，勾“不再提示”就把这次的选择存下。没有托盘（部分 Linux 桌面）时只能退出。
 */
async function closeWindow(window: BrowserWindow) {
  if (!tray || !admission.canUseWorkbench) return void quit()
  let action = background.settings.closeAction
  if (action === 'ask') {
    if (askingClose) return
    askingClose = true
    const place = process.platform === 'darwin' ? '菜单栏' : '托盘'
    try {
      const { response, checkboxChecked } = await dialog.showMessageBox(window, {
        type: 'question',
        message: `关闭窗口后缩小到${place}？`,
        detail: `缩小到${place}后，已经打开的浏览器会继续运行。`,
        buttons: [`缩小到${place}`, '退出', '取消'],
        defaultId: 0,
        cancelId: 2,
        checkboxLabel: '不再提示',
      })
      if (response === 2) return
      action = response === 0 ? 'tray' : 'quit'
      if (checkboxChecked) void background.set({ closeAction: action }).catch((error) => log('warn', 'background.save_failed', error))
    } finally {
      askingClose = false
    }
  }
  if (action === 'quit') void quit()
  else if (!window.isDestroyed()) window.hide()
}

async function quit(installUpdate = false) {
  if (shutdown) return shutdown
  quitting = true
  clearTimeout(retryPolicy)
  policy.dispose()
  shutdown = (async () => {
    await (stoppingCore ?? coreHost.stop()).catch((error) => log('warn', 'core.stop_failed', error))
    tray?.destroy()
    windowFlow.dispose()
    appearance.dispose()
    background.dispose()
    desktopShell.dispose()
    if (installUpdate && updates?.install()) return
    app.exit(0)
  })()
  return shutdown
}

async function enterWorkbench() {
  try {
    localKey = await loadLocalKey(app.getPath('userData'), safeStorage)
    if (!localKey) log('warn', 'secrets.unavailable')
  } catch (error) {
    // 已有密钥文件无法解密：保留原文件，本机凭据功能关闭，不生成新密钥覆盖。
    log('error', 'secrets.key_unreadable', error)
    void dialog.showMessageBox({ type: 'warning', message: '本地加密密钥无法读取', detail: '保存的凭据暂不可用。已有数据未被覆盖。' })
  }
  if (quitting || !admission.canUseWorkbench) return
  coreStarted = true
  coreHost.start()
  openWorkbench()
}

if (!app.requestSingleInstanceLock()) app.exit(0)
else {
  app.on('second-instance', (_event, argv) => {
    if (!argv.some((value) => value.startsWith(`${DESKTOP_SCHEME}:`) && receiveCallback(value))) showWindow()
  })
  app.on('open-url', (event, url) => {
    event.preventDefault()
    receiveCallback(url)
  })
  // 开发模式不注册协议，避免把系统的 solipaw:// 交给裸 Electron；开发时 Google 登录与邮箱注册靠轮询完成。
  if (app.isPackaged) app.setAsDefaultProtocolClient(DESKTOP_SCHEME)
  app.on('activate', showWindow)
  app.on('before-quit', (event) => {
    if (shutdown) return
    event.preventDefault()
    void quit()
  })
  app.on('window-all-closed', () => {
    // 窗口关闭后 core 继续运行；退出只由托盘、菜单或系统关机触发。
  })
  void app.whenReady().then(async () => {
    app.setAboutPanelOptions({ applicationName: ABOUT_NAME, applicationVersion: app.getVersion() })
    if (!location.devServer) serveRenderer(PARTITION)
    const cookies = session.fromPartition(PARTITION).cookies
    const [saved] = await cookies.get({ url: server.origin, name: appearanceCookie }).catch(() => [])
    await appearance.initialize(saved?.value)
    await background.initialize()
    powerMonitor.on('resume', () => {
      updates?.refresh()
      if (!admission.canUseWorkbench) return
      coreHost.post({ type: 'wake' })
    })
    const callback = process.argv.find((value) => value.startsWith(`${DESKTOP_SCHEME}:`))
    if (callback) receiveCallback(callback)
    tray = createAppTray(menuActions)
    renderAppMenu()
    started = true
    publishUpdate()
    await windowFlow.startChecking()
    if (quitting) return
    // 策略请求与 macOS 签名检查并行。合格的客户端不用等安装方式判定就能打开工作台。
    let startup = app.isPackaged ? refreshPolicy() : undefined
    if (!app.isPackaged) admission.apply({ status: 'allowed' })
    void updateInstallMode({ exePath: app.getPath('exe') }).then((installMode) => {
      if (quitting) return
      manualInstall = installMode === 'manual'
      updates = startUpdates({
        policy: () => {
          const decision = startup ?? refreshPolicy()
          startup = undefined
          return decision
        },
        required: () => admission.restricted,
        pauseForInstall: () => coreHost.pauseForInstall(),
        resumeBrowsers: () => { if (!admission.restricted) coreHost.post({ type: 'updateAdmission', blocked: false }) },
        activeBrowsers: () => admission.state.status === 'draining' ? Math.max(1, activeBrowsers) : activeBrowsers,
        getWindow: () => windowFlow.visibleWindow,
        install: () => void quit(true),
        onState: next => {
          transfer = next
          publishUpdate()
        },
        installMode,
        fetch: (url) => net.fetch(url),
        downloadsDir: () => path.join(app.getPath('userData'), 'updates'),
        onFailure: (failure) => void reportUpdateFailure({
          server, updateId, fetch: (url, init) => net.fetch(url, init), log: (event, detail) => log('warn', event, detail),
        }, failure),
      })
    })
  })
}
