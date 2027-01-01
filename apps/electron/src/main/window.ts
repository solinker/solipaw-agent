import { BrowserWindow, screen, shell } from 'electron'
import type { AppearancePreferences } from '@solipaw/contracts/appearance-preferences'
import { BRAND_NAME } from '../shared/brand'
import path from 'node:path'
import { LOCAL_ORIGIN, canGrantPermission, canOpenExternal, isSplashPage, isWorkbenchPage, type PageLocation } from './security'
import { desktopIconPath } from './icons'
import { centerInWorkArea, type SplashLayout } from './startup-window'

export const TITLEBAR_HEIGHT = 44
/** 启动与强更小窗尺寸：常态检查为紧凑卡片，触发强制更新或断网阻断时展开为弹窗尺寸。 */
export const SPLASH_SIZE = {
  compact: { width: 360, height: 240 },
  expanded: { width: 420, height: 380 },
} as const
/** 窗口的会话分区：保留安装版的分区名以迁移已有的设备偏好。 */
export const PARTITION = 'persist:solipaw-desktop'
/** 日志里的地址：只留主机和路径，不带查询串（可能有凭据）。 */
function routeOf(url: string) {
  try {
    const parsed = new URL(url)
    return parsed.host + parsed.pathname
  } catch {
    return url.slice(0, 80)
  }
}

/**
 * 主窗口：sandbox + contextIsolation。主框架只能停留在本地工作台；其他链接交给系统
 * 浏览器，拒绝新窗口与 webview。
 */
export function createMainWindow(options: {
  location: PageLocation
  colors: { background: string; foreground: string }
  /** 预加载接力时设为 false，待首屏加载完成后再由启动协调器显示。 */
  showOnReady?: boolean
  onLog(level: 'info' | 'warn' | 'error', event: string, detail?: unknown): void
}) {
  const { location } = options
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 760,
    minHeight: 560,
    show: false,
    title: BRAND_NAME,
    icon: desktopIconPath(process.platform === 'win32' ? 'app.ico' : 'app.png'),
    // macOS 留红绿灯；Windows / Linux 由页面绘制整条标题栏，右端的最小化、最大化、关闭按钮是系统绘制的 titleBarOverlay。
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 14, y: 24 } }
      : { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: options.colors.background, symbolColor: options.colors.foreground, height: TITLEBAR_HEIGHT } }),
    backgroundColor: options.colors.background,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      partition: PARTITION,
    },
  })
  // 工作台的网页标题跟随页面语言，系统窗口标题始终使用安装版名称。
  window.on('page-title-updated', (event) => event.preventDefault())
  if (process.platform !== 'darwin') window.removeMenu()
  const contents = window.webContents
  const session = contents.session
  session.setPermissionRequestHandler((requester, permission, callback, details) =>
    callback(requester === contents && canGrantPermission(permission, details, location)))
  session.setPermissionCheckHandler((requester, permission, _origin, details) =>
    requester === contents && canGrantPermission(permission, details, location))
  contents.setWindowOpenHandler(({ url }) => {
    if (canOpenExternal(url, location.server)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event) => {
    if (!event.isMainFrame || isWorkbenchPage(event.url, location)) return
    event.preventDefault()
    if (canOpenExternal(event.url, location.server)) void shell.openExternal(event.url)
  })
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame && !isWorkbenchPage(event.url, location)) event.preventDefault()
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
  // 页面刷新的诊断：主框架每次导航与加载完成记一行（地址只留主机和路径，`isInPlace` 为站内导航）。
  const logNavigation = (event: string, detail: Record<string, unknown>) => options.onLog('info', event, JSON.stringify(detail))
  contents.on('did-start-navigation', (_event, url, isInPlace, isMainFrame) => {
    if (isMainFrame) logNavigation('window.navigation_started', { url: routeOf(url), mainFrame: true, inPlace: isInPlace })
  })
  contents.on('did-navigate', (_event, url, status) => logNavigation('window.navigated', { url: routeOf(url), mainFrame: true, status }))
  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame) logNavigation('window.navigated_in_page', { url: routeOf(url), mainFrame: true })
  })
  contents.on('did-finish-load', () => logNavigation('window.loaded', { url: routeOf(contents.getURL()), mainFrame: true }))
  contents.on('render-process-gone', (_event, details) => options.onLog('error', 'renderer.gone', details.reason))
  if (options.showOnReady !== false) window.once('ready-to-show', () => { if (!window.isDestroyed()) window.show() })
  return window
}

const splashLayouts = new WeakMap<BrowserWindow, SplashLayout>()

function splashWorkArea(window?: BrowserWindow) {
  if (window && !window.isDestroyed() && window.isVisible())
    return screen.getDisplayMatching(window.getBounds()).workArea
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
}

function positionSplashWindow(window: BrowserWindow, layout: SplashLayout, animate = false) {
  if (window.isDestroyed()) return
  const target = SPLASH_SIZE[layout]
  const workArea = splashWorkArea(window)
  const next = centerInWorkArea(target, workArea)
  const current = window.getBounds()
  const sizeChanged = current.width !== next.width || current.height !== next.height
  if (process.platform === 'darwin') {
    if (sizeChanged) {
      window.setResizable(true)
      window.setBounds(next, animate)
      window.setResizable(false)
    } else if (current.x !== next.x || current.y !== next.y) {
      window.setPosition(next.x, next.y, animate)
    }
    return
  }
  // Windows / Linux 无边框不可缩放窗口在非 100% DPI 下单次 setBounds 容易偏移：先调尺寸并恢复不可缩放，再按实际尺寸居中定位。
  if (sizeChanged) {
    window.setResizable(true)
    window.setSize(next.width, next.height)
    window.setResizable(false)
  }
  const actual = window.getBounds()
  const centered = centerInWorkArea({ width: actual.width, height: actual.height }, workArea)
  window.setPosition(centered.x, centered.y)
}

/**
 * 启动检查与强制更新小窗：无边框、不可缩放、居中展示，仅允许加载随应用打包的本地页面。
 * 保持非透明以获得系统原生阴影与圆角，并直接使用页面背景色避免闪色块。
 */
export function createSplashWindow(options: {
  layout: SplashLayout
  location: PageLocation
  colors: { surface: string }
  onLog(level: 'info' | 'warn' | 'error', event: string, detail?: unknown): void
}) {
  const { location } = options
  const initial = centerInWorkArea(SPLASH_SIZE[options.layout], splashWorkArea())
  const window = new BrowserWindow({
    x: initial.x,
    y: initial.y,
    width: initial.width,
    height: initial.height,
    show: false,
    frame: false,
    transparent: false,
    closable: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    title: BRAND_NAME,
    icon: desktopIconPath(process.platform === 'win32' ? 'app.ico' : 'app.png'),
    backgroundColor: options.colors.surface,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      partition: PARTITION,
    },
  })
  splashLayouts.set(window, options.layout)
  window.on('page-title-updated', (event) => event.preventDefault())
  if (process.platform !== 'darwin') window.removeMenu()
  const contents = window.webContents
  contents.setWindowOpenHandler(({ url }) => {
    if (canOpenExternal(url, location.server)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event) => {
    if (!event.isMainFrame || isSplashPage(event.url, location)) return
    event.preventDefault()
    if (canOpenExternal(event.url, location.server)) void shell.openExternal(event.url)
  })
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame && !isSplashPage(event.url, location)) event.preventDefault()
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
  contents.on('render-process-gone', (_event, details) => options.onLog('error', 'splash.renderer.gone', details.reason))
  window.once('ready-to-show', () => {
    if (window.isDestroyed()) return
    positionSplashWindow(window, splashLayouts.get(window) ?? options.layout)
    window.show()
  })
  return window
}

export function resizeSplashWindow(window: BrowserWindow, layout: SplashLayout) {
  if (window.isDestroyed()) return
  splashLayouts.set(window, layout)
  positionSplashWindow(window, layout, window.isVisible())
}

export function applySplashColors(window: BrowserWindow, colors: { surface: string }) {
  if (window.isDestroyed()) return
  window.setBackgroundColor(colors.surface)
}

/** 只把校验过的外观偏好随本地页面传递，片段不会发送给开发服务器。 */
function localPage(location: PageLocation, preferences: AppearancePreferences) {
  const url = new URL(location.devServer ?? LOCAL_ORIGIN + '/index.html')
  url.hash = encodeURIComponent(JSON.stringify(preferences))
  return url
}

/** 打包的启动检查 / 强制更新页。 */
export function startupURL(location: PageLocation, preferences: AppearancePreferences) {
  const url = localPage(location, preferences)
  url.searchParams.set('startup', '1')
  return url.href
}

export function applyWindowColors(window: BrowserWindow, colors: { background: string; foreground: string }) {
  if (window.isDestroyed()) return
  window.setBackgroundColor(colors.background)
  if (process.platform !== 'darwin')
    window.setTitleBarOverlay({ color: colors.background, symbolColor: colors.foreground, height: TITLEBAR_HEIGHT })
}
