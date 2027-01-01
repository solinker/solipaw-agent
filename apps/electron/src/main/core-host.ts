import { coreToMainSchema, type CoreConfig, type CoreToMain, type MainToCore } from '../shared/core-protocol'

/** Electron UtilityProcess 中本模块用到的部分，测试中可替换。 */
export interface UtilityProcessLike {
  postMessage(message: MainToCore, transfer?: unknown[]): void
  on(event: 'message', listener: (message: unknown) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
  kill(): boolean
}
export interface PortPair<P> {
  port1: P
  port2: P
}

const RESTART_DELAYS = [1_000, 2_000, 5_000, 10_000, 30_000]
const STABLE_AFTER = 60_000
// 主进程统一限制退出总时间，覆盖关闭浏览器、快照收尾（20 秒）和释放占用（3 秒）。
const SHUTDOWN_TIMEOUT_MS = 30_000

/**
 * 启动并守护 core 进程。崩溃后按退避重启，重启完成后调用 onRestart，
 * 由调用方给当前窗口重新发送 renderer 端口。
 */
export class CoreHost<P> {
  private child?: UtilityProcessLike
  private ready = false
  private waiting: Array<(port: P) => void> = []
  private queued: MainToCore[] = []
  private stopping = false
  private crashes = 0
  private startedAt = 0
  private restartTimer?: ReturnType<typeof setTimeout>
  private everReady = false
  private pauseAck?: (count: number | null) => void
  constructor(
    private readonly options: {
      fork(): UtilityProcessLike
      config(): CoreConfig
      createChannel(): PortPair<P>
      onMessage(message: CoreToMain): void
      onRestart(): void
      onExit?(code: number): void
      now?: () => number
    }
  ) {}
  private now() {
    return this.options.now?.() ?? Date.now()
  }
  start() {
    if (this.child || this.stopping) return
    this.ready = false
    this.startedAt = this.now()
    const child = this.options.fork()
    this.child = child
    child.on('message', (raw) => {
      if (child !== this.child) return
      const parsed = coreToMainSchema.safeParse(raw)
      if (!parsed.success) return
      if (parsed.data.type === 'activity' && parsed.data.blocked) this.pauseAck?.(parsed.data.count)
      if (parsed.data.type === 'ready') {
        const restarted = this.everReady
        this.ready = true
        this.everReady = true
        const waiting = this.waiting
        this.waiting = []
        for (const deliver of waiting) this.open(deliver)
        const queued = this.queued
        this.queued = []
        for (const message of queued) child.postMessage(message)
        if (restarted) this.options.onRestart()
      }
      this.options.onMessage(parsed.data)
    })
    child.on('exit', (code) => {
      if (child !== this.child) return
      this.pauseAck?.(null)
      this.child = undefined
      this.ready = false
      this.options.onExit?.(code)
      if (this.stopping) return
      if (this.now() - this.startedAt > STABLE_AFTER) this.crashes = 0
      const delay = RESTART_DELAYS[Math.min(this.crashes, RESTART_DELAYS.length - 1)]!
      this.crashes++
      this.restartTimer = setTimeout(() => this.start(), delay)
      this.restartTimer.unref?.()
    })
    child.postMessage({ type: 'init', config: this.options.config() })
  }
  private open(deliver: (port: P) => void) {
    const { port1, port2 } = this.options.createChannel()
    this.child!.postMessage({ type: 'connect' }, [port2])
    deliver(port1)
  }
  /** 为 renderer 建立一条新连接；core 未就绪时排队。 */
  connect(deliver: (port: P) => void) {
    if (this.stopping) return
    if (this.child && this.ready) this.open(deliver)
    else this.waiting.push(deliver)
  }
  /** 发送控制消息；core 未就绪时排队到就绪后。 */
  post(message: Extract<MainToCore, { type: 'updateAdmission' | 'wake' | 'desktopCallback' | 'kernelFile' }>) {
    if (this.stopping) return
    if (this.child && this.ready) this.child.postMessage(message)
    else this.queued.push(message)
  }
  /** Freeze new starts before committing a normal install. Refuse to quit without acknowledgement. */
  pauseForInstall(): Promise<number | null> {
    if (!this.running || this.stopping || this.pauseAck) return Promise.resolve(null)
    return new Promise(resolve => {
      const timer = setTimeout(() => this.pauseAck?.(null), 5_000)
      this.pauseAck = count => {
        clearTimeout(timer)
        this.pauseAck = undefined
        resolve(count)
      }
      this.post({ type: 'updateAdmission', blocked: true })
    })
  }

  get running() {
    return Boolean(this.child && this.ready)
  }
  /** 请求 core 关闭本地库后退出；超时则强制结束。 */
  stop(timeoutMs = SHUTDOWN_TIMEOUT_MS): Promise<void> {
    this.stopping = true
    this.pauseAck?.(null)
    clearTimeout(this.restartTimer)
    this.waiting = []
    const child = this.child
    if (!child) return Promise.resolve()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill()
        resolve()
      }, timeoutMs)
      child.on('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      child.postMessage({ type: 'shutdown' })
    })
  }
}
