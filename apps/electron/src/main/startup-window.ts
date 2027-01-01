export type WindowPhase = 'idle' | 'splash' | 'handoff' | 'main'
export type SplashLayout = 'compact' | 'expanded'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface SplashWindowLike {
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
  destroy(): void
  on(event: 'close' | 'closed', listener: (...args: unknown[]) => void): unknown
  once(event: 'show' | 'ready-to-show', listener: () => void): unknown
  removeListener(event: 'show' | 'ready-to-show', listener: () => void): unknown
}

export interface MainWindowLike {
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
  destroy(): void
  once(event: 'ready-to-show' | 'closed', listener: () => void): unknown
  webContents: {
    getURL(): string
    on(event: 'did-finish-load', listener: () => void): unknown
    removeListener(event: 'did-finish-load', listener: () => void): unknown
  }
}

/** 计算窗口在显示器可用工作区中居中的矩形，并在工作区小于窗口时钳制到左上角。 */
export function centerInWorkArea(target: { width: number; height: number }, workArea: Rect): Rect {
  const x = Math.round(workArea.x + Math.max(0, (workArea.width - target.width) / 2))
  const y = Math.round(workArea.y + Math.max(0, (workArea.height - target.height) / 2))
  return { x, y, width: target.width, height: target.height }
}

function focusWindow(window: { isDestroyed(): boolean; isMinimized(): boolean; restore(): void; show(): void; focus(): void }) {
  if (window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

/**
 * 协调启动小窗与主窗口的双窗接力：
 * 1. 启动时先展示无边框小窗（`splash`）；
 * 2. 检查和登录同步完成后隐藏加载主窗口（`handoff`），工作台、登录页或断网页就绪后再切换（`main`）；
 * 3. 若触发强更阻断，则销毁主窗并回到展开尺寸的更新小窗。
 */
export class StartupWindowCoordinator<TSplash extends SplashWindowLike, TMain extends MainWindowLike> {
  private phase: WindowPhase = 'idle'
  private splash: TSplash | undefined
  private splashLayout: SplashLayout = 'compact'
  private main: TMain | undefined
  private handoffCleanup: (() => void) | undefined

  constructor(private readonly options: {
    createSplash(layout: SplashLayout): TSplash
    resizeSplash(window: TSplash, layout: SplashLayout): void
    createMain(options: { showOnReady: boolean }): TMain
    isMainDestination(url: string): boolean
    onSplashClose(): void
  }) {}

  get currentPhase(): WindowPhase {
    return this.phase
  }

  get splashWindow(): TSplash | undefined {
    return this.splash && !this.splash.isDestroyed() ? this.splash : undefined
  }

  get mainWindow(): TMain | undefined {
    return this.main && !this.main.isDestroyed() ? this.main : undefined
  }

  /** 当前对外可见的窗口：接力完成前只返回小窗，避免外部逻辑提前显示仍在预加载的主窗。 */
  get visibleWindow(): TMain | TSplash | undefined {
    return this.phase === 'main' ? this.mainWindow : this.splashWindow
  }

  /** 当前所有存活的应用窗口（过渡期最多同时存在小窗与预加载主窗）。 */
  get windows(): (TMain | TSplash)[] {
    const list: (TMain | TSplash)[] = []
    if (this.mainWindow) list.push(this.mainWindow)
    if (this.splashWindow) list.push(this.splashWindow)
    return list
  }

  /** 小窗首帧就绪时已请求显示。macOS 锁屏时可能一直不发 show，不能让准入检查依赖窗口可见性。 */
  startChecking(): Promise<void> {
    const splash = this.startSplash('compact')
    return new Promise(resolve => {
      const ready = () => {
        splash.removeListener('show', ready)
        splash.removeListener('ready-to-show', ready)
        resolve()
      }
      splash.once('show', ready)
      splash.once('ready-to-show', ready)
    })
  }

  private startSplash(layout: SplashLayout): TSplash {
    this.splashLayout = layout
    const existing = this.splashWindow
    if (existing) {
      this.options.resizeSplash(existing, layout)
      focusWindow(existing)
      return existing
    }
    this.phase = 'splash'
    const window = this.options.createSplash(layout)
    this.splash = window
    window.on('close', () => {
      if (this.splash === window) this.options.onSplashClose()
    })
    window.on('closed', () => {
      if (this.splash === window) this.splash = undefined
    })
    return window
  }

  setSplashLayout(layout: SplashLayout) {
    if (this.splashLayout === layout) return
    this.splashLayout = layout
    const window = this.splashWindow
    if (window) this.options.resizeSplash(window, layout)
  }

  /**
   * 准备进入工作台：若当前处于启动小窗阶段，则隐藏创建主窗并等待首屏就绪后再接力；
   * 若主窗已存在或启动已完成，则直接复用/创建主窗。
   */
  beginHandoff(): TMain {
    const existingMain = this.mainWindow
    if (existingMain) return existingMain
    if (!this.splashWindow) {
      this.phase = 'main'
      return this.mountMain(true)
    }
    this.phase = 'handoff'
    const window = this.mountMain(false)
    let readyToShow = false
    let pageLoaded = false
    const reveal = () => {
      if (this.phase !== 'handoff' || this.main !== window || window.isDestroyed()) return
      this.clearHandoff()
      this.phase = 'main'
      focusWindow(window)
      this.destroySplash()
    }
    const tryReveal = () => {
      if (readyToShow && pageLoaded) reveal()
    }
    const onFinishLoad = () => {
      if (this.options.isMainDestination(window.webContents.getURL())) {
        pageLoaded = true
        tryReveal()
      }
    }
    window.once('ready-to-show', () => {
      readyToShow = true
      tryReveal()
    })
    window.webContents.on('did-finish-load', onFinishLoad)
    this.handoffCleanup = () => {
      if (!window.isDestroyed()) window.webContents.removeListener('did-finish-load', onFinishLoad)
    }
    return window
  }

  /** 托盘、Dock、单实例激活时的统一入口。返回 `'created-main'` 表示重建了已关闭的主窗，调用方需打开工作台。 */
  showActiveWindow(canUseWorkbench: boolean): 'focused' | 'created-main' | 'ignored' {
    if (this.phase === 'idle') return 'ignored'
    if (this.phase === 'splash' || this.phase === 'handoff') {
      const splash = this.splashWindow
      if (splash) {
        focusWindow(splash)
        return 'focused'
      }
      if (!canUseWorkbench) {
        this.startSplash(this.splashLayout)
        return 'focused'
      }
      const main = this.mainWindow
      if (main) {
        this.clearHandoff()
        this.phase = 'main'
        focusWindow(main)
        return 'focused'
      }
      this.phase = 'main'
      this.mountMain(true)
      return 'created-main'
    }
    const main = this.mainWindow
    if (main) {
      focusWindow(main)
      return 'focused'
    }
    if (!canUseWorkbench) {
      this.startSplash(this.splashLayout)
      return 'focused'
    }
    this.mountMain(true)
    return 'created-main'
  }

  /** 运行中触发强制更新（排空完成后）：销毁大窗并切回紧凑更新小窗。 */
  returnToSplash(layout: SplashLayout = 'expanded') {
    this.clearHandoff()
    const oldMain = this.main
    this.main = undefined
    if (oldMain && !oldMain.isDestroyed()) oldMain.destroy()
    this.startSplash(layout)
  }

  dispose() {
    this.clearHandoff()
  }

  private mountMain(showOnReady: boolean): TMain {
    const window = this.options.createMain({ showOnReady })
    this.main = window
    window.once('closed', () => {
      if (this.main === window) {
        this.main = undefined
        this.clearHandoff()
      }
    })
    return window
  }

  private destroySplash() {
    const oldSplash = this.splash
    this.splash = undefined
    if (oldSplash && !oldSplash.isDestroyed()) oldSplash.destroy()
  }

  private clearHandoff() {
    this.handoffCleanup?.()
    this.handoffCleanup = undefined
  }
}
