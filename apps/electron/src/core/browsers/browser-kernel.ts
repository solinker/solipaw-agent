import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { z } from 'zod'
import {
  describeFingerprintBrowser,
  supportsSharedWidevine,
  forgetFingerprintBrowser,
  loadFingerprintCatalog,
  probeProxyExit,
  resolveFingerprintExecutable,
  validateFingerprintConfig,
} from '@solipaw/engine'
import {
  browserKernelMilestoneSchema,
  browserKernelReleaseUrl,
  browserKernelBuildInfoSchema,
  type BrowserKernelBuild,
  browserKernelPlatformOf,
  isFirefoxKernel,
  fingerprintClaimedOs,
  withCatalogGpus,
  fingerprintGpuUsable,
  fingerprintIsDesktopOs,
  firefoxDesktopTargets,
  CHROMIUM_KERNEL,
  type KernelFamily,
  type LocalKernelCommand,
  type BrowserKernelOption,
  type BrowserKernelPlatform,
  type FingerprintConfig,
  type FingerprintGpu,
  type FingerprintPlatform,
} from '@solipaw/contracts'
import type { BrowserKernelVersion } from '@solipaw/api'
import type { BrowserKernelState, KernelOverview, KernelVersionInfo } from '@solipaw/api/desktop'
import { resolveWidevine, type WidevineSetting } from './widevine'
import type { BrowserKernelPort } from './browser-settings-store'
import type { FetchLike } from '../sync/server-client'
import { commandFailure, extractZip, windowsTool } from '../system-tools'

const hostPlatforms: Partial<Record<NodeJS.Platform, FingerprintPlatform>> = { darwin: 'macos', win32: 'windows', linux: 'linux' }
const hostFingerprintPlatform = () => hostPlatforms[process.platform]

const execute = promisify(execFile)
/** 下载或安装中的状态（不带 `quiet`：有没有人在等由 `state` 现算）。 */
type KernelProgress = Extract<BrowserKernelState, { status: 'downloading' | 'installing' }>
type InstallOptions = { progress: boolean; keep: string[]; beforeActivate?: () => Promise<void> }
type KernelProgressBody = KernelProgress extends infer State ? (State extends unknown ? Omit<State, 'milestone' | 'quiet'> : never) : never

/**
 * 这个版本的内核用不了：没装又下载不了（`missing`：手动指定的位置失效、没有下载来源），或者下载、校验、安装失败（`download`，
 * 工作台的下载失败提示里可以重试）。
 */
export class KernelUnavailableError extends Error {
  override name = 'KernelUnavailableError'
  constructor(
    readonly milestone: string,
    message: string,
    readonly reason: 'missing' | 'download'
  ) {
    super(message)
  }
}

/** 等 `work`，`signal` 取消时只是不再等，`work` 照常进行。 */
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason instanceof Error ? signal.reason : new Error('已取消'))
    signal.addEventListener('abort', abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/** 本机内核的位置；环境变量优先，自动下载写入同一个文件。 */
export const BROWSER_KERNEL_FILENAME = 'browser-kernel.json'
/** 自动下载的内核解压在这里，每个构建一个目录。 */
export const BROWSER_KERNELS_DIRECTORY = 'browser-kernels'
/** 已有内核时多久检查一次各个大版本的新构建。 */
export const BROWSER_KERNEL_UPDATE_INTERVAL = 6 * 60 * 60 * 1000
/**
 * `kernels` 按大版本记录程序位置；`executable` 是旧格式或手写的单个内核；
 * `local` 是旧版本登记的本地内核，已不再使用，读到时忽略。
 */
const kernelFileSchema = z.strictObject({
  executable: z.string().min(1).optional(),
  kernels: z.record(browserKernelMilestoneSchema, z.string().min(1)).optional(),
  local: z.unknown().optional(),
})
type KernelFile = z.infer<typeof kernelFileSchema>
/** 大版本取自内核报告的 Chromium 版本（`159.0.…` → `m159`）。 */
const milestoneOfChromium = (chromium: string) => `m${chromium.split('.')[0]}`
/** Firefox 构建号保留 f 前缀，旧版 Chromium 仍由版本号推导。 */
const milestoneOfBuild = (build: string) => isFirefoxKernel(build) ? build.split('.')[0]! : milestoneOfChromium(build)
const displayVersion = (milestone: string, version: string) =>
  isFirefoxKernel(milestone) ? { chromium: '', firefoxVersion: version } : { chromium: version }
/** 解压后约是压缩包的 2.3 倍，再留一些余量。 */
const EXTRACTED_RATIO = 3
/**
 * 同一次下载里断开（网络错误、连接卡住、服务器 5xx）时自动重试的次数和间隔，每次接着已经下载的部分续传；
 * 校验失败、4xx 这类重试也没用的错误直接报。
 */
const DOWNLOAD_ATTEMPTS = 5
const retryDelay = (attempt: number) => Math.min(2000 * 2 ** (attempt - 1), 30_000)
/** 这么久没有收到数据就当作断开，交给重试；不设时卡住的连接会一直挂着。 */
const DOWNLOAD_STALL_TIMEOUT = 30_000
const megabytes = (bytes: number) => Math.ceil(bytes / 1024 / 1024)
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const programDirectory = async (executable: string) =>
  path.dirname(await resolveFingerprintExecutable(executable).catch(() => executable))

/** 可用磁盘空间（字节）；系统不支持时不检查。 */
async function freeSpace(directory: string) {
  try {
    const { bavail, bsize } = await statfs(directory)
    return bavail * bsize
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

export interface BrowserKernelSource {
  resolve(milestone: string, platform: BrowserKernelPlatform): Promise<BrowserKernelBuild>
  /** 后台能提供的版本；没有时只列出已安装的。 */
  list?(): Promise<BrowserKernelVersion[]>
  /** 编辑指纹时可选的 GPU（服务器的数据库是唯一来源），各个大版本通用；不在本机保留。 */
  gpus?(): Promise<FingerprintGpu[]>
  fetch: FetchLike
  log?(level: 'info' | 'warn' | 'error', event: string, detail?: string): void
}

/**
 * 内置指纹浏览器（solibrowser）在这台电脑上的实例，每个大版本一个；没有安装时从服务器下载（有 `source` 时）。
 * Chromium 和 Firefox 按各自的大版本登记，用户资料独立。
 */
export class BrowserKernel implements BrowserKernelPort {
  private readonly installing = new Map<string, Promise<string>>()
  private readonly updating = new Map<string, Promise<void>>()
  /** 下载一个接一个进行：残留清理和磁盘空间检查都按同一时间只有一次下载来算。 */
  private queue: Promise<unknown> = Promise.resolve()
  /** 进程里第一次后台检查时清理旧构建，之后不再清理。 */
  private cleaned = false
  /** 下载或安装中的进度，按大版本。 */
  private readonly progress = new Map<string, KernelProgress>()
  /** 正在等这个版本装好的调用方个数（打开浏览器、读能力清单、页面的 `prepareKernel`）；没有人等的下载是预下载。 */
  private readonly waiting = new Map<string, number>()
  /** 最近一次下载的失败原因，下载成功后清掉。 */
  private readonly failure = new Map<string, string>()
  /** 收到版本号的现算状态；收到状态的原样推送（不能被之后的变化合并掉，见 `waitInstall`）。 */
  private readonly listeners = new Set<(change: string | BrowserKernelState) => void>()
  /** 正在下载的版本，设置里可以停下。 */
  private readonly cancels = new Map<string, AbortController>()
  /** 上次检查查到的各版本在后台的当前构建。 */
  private readonly latest = new Map<string, string>()
  private checkedAt: number | null = null
  /** 各构建目录占的字节数。 */
  private readonly sizes = new Map<string, number>()
  constructor(
    private readonly dataDirectory: string,
    private readonly source?: BrowserKernelSource,
    private readonly options: {
      /** 只有可显示原生确认面板的受支持桌面端才提供。 */
      local?: {
        pick(family: KernelFamily): Promise<string | null>
        get(): Record<string, string>
        set(entries: Record<string, string>): void
      }
      freeSpace?: (directory: string) => Promise<number>
      /** 测试用：缩短重试间隔和卡住判定。 */
      download?: { attempts?: number; delay?: (attempt: number) => number; stall?: number }
      widevine?: { get(): WidevineSetting; set(value: WidevineSetting): void }
      /** 自动更新开关存在哪里（core 的本机键值表）；省略时总是自动更新。 */
      autoUpdate?: { get(): boolean; set(enabled: boolean): void }
      /** 测试用：代替读系统进程列表，返回浏览器主进程的命令行。 */
      processes?: () => Promise<string[]>
    } = {}
  ) {}
  private get kernelFile() {
    return path.join(this.dataDirectory, BROWSER_KERNEL_FILENAME)
  }
  private get kernelsDirectory() {
    return path.join(this.dataDirectory, BROWSER_KERNELS_DIRECTORY)
  }
  /** 手写的 `executable` 或环境变量指定的程序占哪个大版本：读程序自己报告的版本（engine 记着结果），读取失败时占用当前 Chromium 的位置，以便显示错误并阻止自动下载。 */
  private async manualMilestone(executable: string) {
    try {
      const kernel = await describeFingerprintBrowser(await resolveFingerprintExecutable(executable))
      return kernel.engine === 'gecko' ? kernel.revision : milestoneOfChromium(kernel.chromiumVersion)
    } catch {
      return CHROMIUM_KERNEL
    }
  }
  private async readFile() {
    const text = await readFile(this.kernelFile, 'utf8').catch(() => null)
    return text === null ? null : kernelFileSchema.parse(JSON.parse(text))
  }
  /** 构建目录在 `browser-kernels/` 里时是它的构建号；手写的位置、环境变量都不算。 */
  private managedBuildOf(executable: string) {
    const inside = path.relative(this.kernelsDirectory, executable)
    if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) return null
    return inside.split(path.sep)[0] ?? null
  }
  /**
   * 每个大版本的程序位置。环境变量和手写的 `executable` 是开发用的单个内核，只占它自己的大版本，别的版本照常下载；
   * 旧版只记一个 `executable` 的文件，自己下载的构建按构建号归到它的大版本。
   */
  private async entries(includeLocal = true) {
    const entries = new Map<string, string>()
    const override = process.env.SOLIPAW_BROWSER_EXECUTABLE
    const file = await this.readFile().catch((error: unknown) => {
      if (override) return null
      throw error
    })
    for (const [milestone, executable] of Object.entries(file?.kernels ?? {})) entries.set(milestone, executable)
    if (file?.executable) {
      const build = this.managedBuildOf(file.executable)
      if (build === null) entries.set(await this.manualMilestone(file.executable), file.executable)
      else if (!entries.has(milestoneOfBuild(build))) entries.set(milestoneOfBuild(build), file.executable)
    }
    if (includeLocal && this.options.local) {
      for (const [milestone, program] of Object.entries(this.options.local.get())) entries.set(milestone, program)
    }
    if (override) entries.set(await this.manualMilestone(override), override)
    return entries
  }
  /** 已经配置好的内核，不下载。 */
  private async located(milestone: string) {
    if (!browserKernelMilestoneSchema.safeParse(milestone).success) throw new Error('内置浏览器内核尚未安装')
    const executable = (await this.entries()).get(milestone)
    if (executable === undefined) throw new Error('内置浏览器内核尚未安装')
    if (this.options.local?.get()[milestone] === executable) {
      const actual = await this.inspectLocal(executable, isFirefoxKernel(milestone) ? 'firefox' : 'chromium')
      if (actual !== milestone) throw new KernelUnavailableError(milestone, '本机内核版本已变更，请重新选择', 'missing')
      return executable
    }
    const program = await resolveFingerprintExecutable(executable)
    const build = this.managedBuildOf(executable)
    if (build && milestoneOfBuild(build) !== milestone)
      throw new KernelUnavailableError(milestone, '安装的内核版本与配置不符', 'missing')
    if (isFirefoxKernel(milestone) || !build) {
      const kernel = await describeFingerprintBrowser(program).catch(() => null)
      if (!kernel) throw new KernelUnavailableError(milestone, '无法读取此版本的内核', 'missing')
      if (kernel.engine !== 'gecko' && milestoneOfChromium(kernel.chromiumVersion) !== milestone)
        throw new KernelUnavailableError(milestone, '本机 Chromium 内核版本与配置不符', 'missing')
      if (kernel.engine === 'gecko' ? kernel.revision !== milestone : isFirefoxKernel(milestone))
        throw new KernelUnavailableError(milestone, 'Firefox 内核版本与配置不符', 'missing')
    }
    return program
  }
  private async installedVersion(milestone: string, build: string | null, fallback: string) {
    if (build) return displayVersion(milestone, build.split('-')[0]!.replace(/^f/, ''))
    const kernel = await describeFingerprintBrowser(await this.located(milestone)).catch(() => null)
    return kernel?.engine === 'gecko'
      ? { chromium: '', firefoxVersion: kernel.firefoxVersion }
      : { chromium: kernel?.chromiumVersion ?? fallback }
  }
  private async managedBuild(milestone: string) {
    const executable = (await this.entries().catch(() => new Map<string, string>())).get(milestone)
    return executable === undefined || executable === process.env.SOLIPAW_BROWSER_EXECUTABLE ? null : this.managedBuildOf(executable)
  }
  /**
   * 已下载的内核被移走后可以重新下载。开发版指定的程序失效时提示重新选择，避免悄悄切换构建。
   */
  private async downloadable(milestone: string) {
    if (!this.source || !browserKernelMilestoneSchema.safeParse(milestone).success) return false
    return !(await this.manualMilestones()).has(milestone)
  }
  /** 开发版选择、环境变量和手写位置占用的大版本。 */
  private async manualMilestones() {
    const manual = new Set(Object.keys(this.options.local?.get() ?? {}))
    const file = await this.readFile().catch(() => null)
    for (const [milestone, executable] of Object.entries(file?.kernels ?? {})) {
      if (!isFirefoxKernel(milestone) || this.managedBuildOf(executable) !== null) continue
      // 仍在本机的应用优先。权限错误不能被当作应用已移走。
      const missing = await stat(executable).then(() => false, (error: NodeJS.ErrnoException) => error.code === 'ENOENT')
      if (!missing) manual.add(milestone)
    }
    if (file?.executable && this.managedBuildOf(file.executable) === null) manual.add(await this.manualMilestone(file.executable))
    const override = process.env.SOLIPAW_BROWSER_EXECUTABLE
    if (override) manual.add(await this.manualMilestone(override))
    return manual
  }
  /**
   * 这个版本的程序；没装时下载并等它装好（显示进度）。所有启动内置浏览器的地方都经过这里，
   * 读能力清单、校验配置也是。`signal` 取消时只是这个调用方不再等，下载在后台继续（转为预下载）。
   */
  async executable(milestone = CHROMIUM_KERNEL, options: { signal?: AbortSignal } = {}) {
    try {
      return await this.located(milestone)
    } catch (error) {
      if (error instanceof KernelUnavailableError) throw error
      if (!(await this.downloadable(milestone))) throw new KernelUnavailableError(milestone, messageOf(error), 'missing')
      return this.waitInstall(milestone, options.signal)
    }
  }
  /**
   * 有人要用这个没装的版本：下载并等它装好。还没有进度时先推一次“未安装”，页面据此知道之后推来的失败是这一次的
   * （换取下载地址就失败时不经过 `downloading`）；直接推状态，不会和紧接着的失败合并成一条。
   */
  private waitInstall(milestone: string, signal?: AbortSignal) {
    const work = this.install(milestone)
    if (!this.progress.has(milestone)) this.changed(milestone, { milestone, status: 'missing' })
    return this.wait(milestone, work, signal)
  }
  /** 有人在等这次下载：进度不再是 `quiet`；等的人都走了又变回 `quiet`。 */
  private async wait(milestone: string, work: Promise<string>, signal?: AbortSignal) {
    signal?.throwIfAborted()
    this.waiting.set(milestone, (this.waiting.get(milestone) ?? 0) + 1)
    if (this.progress.has(milestone)) this.changed(milestone)
    try {
      return await (signal ? abortable(work, signal) : work).catch((error: unknown) => {
        if (signal?.aborted || error instanceof KernelUnavailableError) throw error
        throw new KernelUnavailableError(milestone, messageOf(error), 'download')
      })
    } finally {
      const left = (this.waiting.get(milestone) ?? 1) - 1
      if (left > 0) this.waiting.set(milestone, left)
      else this.waiting.delete(milestone)
      if (this.progress.has(milestone)) this.changed(milestone)
    }
  }
  /** A broken installation must report its actual error, never fall back to draft validation. */
  async unregistered(milestone = CHROMIUM_KERNEL) {
    return !(await this.entries()).has(milestone)
  }
  available(milestone = CHROMIUM_KERNEL) {
    return this.located(milestone).then(
      () => true,
      () => false
    )
  }
  /**
   * 编辑指纹时可选的版本：后台启用、有这台电脑系统安装包的，加上已经安装的（后台停用后照样能用）。
   * 读不到后台（离线）时只有已安装的。
   */
  async kernels(onIncomplete?: () => void): Promise<BrowserKernelOption[]> {
    const platform = browserKernelPlatformOf(process.platform, process.arch)
    const remote = this.source?.list ? await this.source.list().catch(() => {
      onIncomplete?.()
      return []
    }) : []
    const canDownload = Boolean(this.source)
    const options = new Map<string, BrowserKernelOption>()
    for (const version of remote) {
      if (!platform || !canDownload || !version.platforms.includes(platform)) continue
      options.set(version.milestone, { milestone: version.milestone, ...displayVersion(version.milestone, version.version), available: true, installed: false })
    }
    const local = this.options.local?.get()
    const entries = await this.entries().catch(() => {
      onIncomplete?.()
      return new Map<string, string>()
    })
    for (const [milestone, executable] of entries) {
      const selected = local?.[milestone] === executable
      const installed = await this.available(milestone)
      if (!installed && !selected) continue
      const version = installed
        ? await this.installedVersion(milestone, this.managedBuildOf(executable), options.get(milestone)?.chromium ?? '')
        : { chromium: '' }
      options.set(milestone, { milestone, ...version, available: options.has(milestone), installed, ...(selected && { local: true }) })
    }
    return [...options.values()].sort((a, b) => Number(b.milestone.slice(1)) - Number(a.milestone.slice(1)))
  }

  get localKernelFamilies(): KernelFamily[] {
    if (!this.options.local) return []
    // Gecko 的启动协议目前仅支持 macOS arm64。
    return process.platform === 'darwin' && process.arch === 'arm64' ? ['chromium', 'firefox'] : ['chromium']
  }

  private readonly localSignatures = new Map<string, string>()
  private choosingKernel = false
  /** 本机覆盖单独保存，恢复内置版本时无需重新下载。网页只能指定类型或要恢复的大版本。 */
  async localKernel(command: LocalKernelCommand) {
    const local = this.options.local
    if (!local || (command.action === 'choose' && !this.localKernelFamilies.includes(command.family)))
      throw new Error('当前环境不支持选择本机内核')
    if (this.choosingKernel) return null
    this.choosingKernel = true
    try {
      let milestone: string
      let program: string | undefined
      if (command.action === 'choose') {
        const selection = await local.pick(command.family)
        if (!selection) return null
        program = await this.localProgram(selection, command.family)
        milestone = await this.inspectLocal(program, command.family, true)
        const override = process.env.SOLIPAW_BROWSER_EXECUTABLE
        if (override && await this.manualMilestone(override) === milestone)
          throw new KernelUnavailableError(milestone, '请先移除同版本的 SOLIPAW_BROWSER_EXECUTABLE 设置并重启', 'missing')
      } else {
        milestone = command.milestone
      }
      await this.exclusive(async () => {
        const entries = { ...local.get() }
        if (program) {
          for (const [previous, executable] of Object.entries(entries)) {
            if (executable === program && previous !== milestone) {
              delete entries[previous]
              this.changed(previous)
            }
          }
          entries[milestone] = program
        } else delete entries[milestone]
        local.set(entries)
        this.failure.delete(milestone)
        this.latest.delete(milestone)
        this.changed(milestone)
      })
      return milestone
    } catch (error) {
      if (error instanceof KernelUnavailableError) throw error
      throw new Error('无法登记本机内核，请检查程序和目录权限')
    } finally {
      this.choosingKernel = false
    }
  }

  private async localProgram(selection: string, family: KernelFamily) {
    const firefox = family === 'firefox'
    const bundle = process.platform === 'darwin' && selection.endsWith('.app')
    const program = bundle ? path.join(selection, 'Contents', 'MacOS', firefox ? 'firefox' : 'SoliBrowser') : selection
    // 用户确认的应用不能通过内部链接指向包外，也不能选会被自动清理的下载目录。
    if (!path.isAbsolute(program) || this.managedBuildOf(program) !== null ||
        await realpath(program).catch(() => null) !== program || !(await stat(program)).isFile() ||
        (process.platform === 'win32' && !program.toLowerCase().endsWith('.exe')))
      throw new KernelUnavailableError(family, '请选择可执行文件或完整应用，不能使用程序链接或自动下载目录', 'missing')
    if (bundle && firefox) {
      const manifest = path.join(selection, 'Contents', 'Resources', 'application.ini')
      if (await realpath(manifest).catch(() => null) !== manifest || !(await stat(manifest)).isFile() ||
          (await stat(manifest)).size > 64 * 1024 || !/^Name=Firefox\s*$/m.test(await readFile(manifest, 'utf8')))
        throw new KernelUnavailableError(family, '请选择 SoliBrowser Firefox 应用（.app）', 'missing')
    }
    return program
  }

  private async inspectLocal(program: string, family: KernelFamily, force = false) {
    const file = await stat(program).catch(() => null)
    if (!file?.isFile() || await realpath(program).catch(() => null) !== program)
      throw new KernelUnavailableError(family, '本机内核不可用，请重新选择或恢复内置版本', 'missing')
    // 同一输出路径可能刚完成增量构建。重新探测后再核对版本，避免沿用旧能力启动。
    const signature = `${file.ino}:${file.size}:${file.mtimeMs}:${file.ctimeMs}`
    if (force || this.localSignatures.get(program) !== signature) {
      forgetFingerprintBrowser(program)
      this.localSignatures.set(program, signature)
    }
    const kernel = await resolveFingerprintExecutable(program).then((resolved) =>
      resolved === program ? describeFingerprintBrowser(program) : null).catch(() => null)
    const firefox = kernel?.engine === 'gecko'
    const milestone = !kernel ? '' : firefox ? kernel.revision : milestoneOfChromium(kernel.chromiumVersion)
    if (!kernel || firefox !== (family === 'firefox') || kernel.platform !== hostFingerprintPlatform() ||
        kernel.arch !== process.arch || !browserKernelMilestoneSchema.safeParse(milestone).success)
      throw new KernelUnavailableError(family, '内核不兼容，请检查 SoliBrowser 类型、系统和架构', 'missing')
    return milestone
  }
  /** 一个接一个执行下载和安装。 */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.catch(() => undefined).then(work)
    this.queue = next.catch(() => undefined)
    return next
  }
  /**
   * 同一个版本同一时间只下载一次，预下载和配置管理共用同一次下载。
   * 失败时有人在等才记成失败（页面提示、可以重试）；没有人等的预下载失败只记日志，等用到时再下载、再报。
   */
  private install(milestone = CHROMIUM_KERNEL) {
    let installing = this.installing.get(milestone)
    if (!installing) {
      // 上次的失败原因留到这次有结果为止会被当成这次的：重新开始时清掉。
      this.failure.delete(milestone)
      installing = (this.updating.get(milestone) ?? Promise.resolve())
        .catch(() => undefined)
        .then(() => this.exclusive(() => this.download(milestone)))
        .then(
          (program) => {
            this.failure.delete(milestone)
            return program
          },
          (error: unknown) => {
            if (error instanceof KernelDownloadCancelled) this.failure.delete(milestone)
            else if (this.waiting.get(milestone)) this.failure.set(milestone, messageOf(error).slice(0, 400))
            else this.source?.log?.('warn', 'browser_kernel.prefetch_failed', `${milestone} ${messageOf(error)}`)
            throw error
          }
        )
        .finally(() => {
          this.installing.delete(milestone)
          this.progress.delete(milestone)
          this.changed(milestone)
        })
      this.installing.set(milestone, installing)
    }
    return installing
  }
  async state(milestone = CHROMIUM_KERNEL): Promise<BrowserKernelState> {
    const progress = this.progress.get(milestone)
    if (progress) return this.waiting.get(milestone) ? progress : { ...progress, quiet: true }
    if (await this.available(milestone)) return { milestone, status: 'ready' }
    const failure = this.failure.get(milestone)
    return failure ? { milestone, status: 'failed', error: failure } : { milestone, status: 'missing' }
  }
  /** 订阅时先发下载中、失败的版本，之后哪个版本变了发哪个（带着状态的变化按顺序原样发）。 */
  async *watch(signal?: AbortSignal): AsyncGenerator<BrowserKernelState> {
    const queue: (string | BrowserKernelState)[] = [...new Set([...this.progress.keys(), ...this.failure.keys()])]
    let wake: (() => void) | undefined
    const listener = (change: string | BrowserKernelState) => {
      // 同一个版本排着的现算状态只留一个；带着状态的每条都留。
      if (typeof change !== 'string' || !queue.includes(change)) queue.push(change)
      wake?.()
    }
    const abort = () => wake?.()
    this.listeners.add(listener)
    signal?.addEventListener('abort', abort)
    try {
      while (!signal?.aborted) {
        const next = queue.shift()
        if (next !== undefined) {
          yield typeof next === 'string' ? await this.state(next) : next
          continue
        }
        await new Promise<void>((resolve) => (wake = resolve))
        wake = undefined
      }
    } finally {
      this.listeners.delete(listener)
      signal?.removeEventListener('abort', abort)
    }
  }
  private report(progress: KernelProgress) {
    this.progress.set(progress.milestone, progress)
    this.changed(progress.milestone)
  }
  /** 这个版本变了：订阅方现算它的状态；给了 `state` 时原样推送这一条。 */
  private changed(milestone: string, state?: BrowserKernelState) {
    for (const listener of this.listeners) listener(state ?? milestone)
  }
  /**
   * 登录后在后台调用：自己下载的各个版本检查有没有新构建。不预先下载：新配置的内核建的时候才挑，
   * 打开配置时再下载。
   * 第一次调用时删掉上次更新换下来的旧构建（那时还没有浏览器在用它）。失败只记日志。
   */
  async background() {
    const source = this.source
    if (!source) return
    try {
      if (!this.cleaned) {
        this.cleaned = true
        await this.prune([])
      }
      const outdated = await this.checkBuilds()
      if (this.autoUpdate) for (const milestone of outdated) await this.update(milestone)
    } catch (error) {
      source.log?.('warn', 'browser_kernel.background_failed', messageOf(error))
    }
  }
  /**
   * 同一大版本发布了新构建时下载并切换；正在运行的浏览器继续用旧构建，旧构建下次启动时删掉。
   * 后台更新不显示进度（`visible` 省略）；设置里点的更新显示进度，有人在等时失败记下原因。
   */
  private update(milestone: string, visible = false) {
    let updating = this.updating.get(milestone)
    if (!updating) {
      updating = (async () => {
        const source = this.source
        const current = await this.managedBuild(milestone)
        if (!source || current === null || this.installing.has(milestone)) return
        const kernel = await this.resolveBuild(milestone)
        this.latest.set(milestone, kernel.build)
        if (kernel.build === current) return
        await this.exclusive(async () => {
          // 等待下载地址或排队期间，用户可能已改用本机应用。
          if (await this.managedBuild(milestone) !== current) return
          await this.fetchAndInstall(kernel, { progress: visible, keep: [current, kernel.build] })
          this.failure.delete(milestone)
          source.log?.('info', 'browser_kernel.updated', `${current} -> ${kernel.build}`)
        })
      })().catch((error: unknown) => {
        if (visible && this.waiting.get(milestone) && !(error instanceof KernelDownloadCancelled))
          this.failure.set(milestone, messageOf(error).slice(0, 400))
        throw error
      }).finally(() => {
        this.updating.delete(milestone)
        this.progress.delete(milestone)
        this.changed(milestone)
      })
      this.updating.set(milestone, updating)
    }
    return updating
  }
  private platform() {
    const platform = browserKernelPlatformOf(process.platform, process.arch)
    if (!platform) throw new Error('当前系统暂不支持内置浏览器')
    return platform
  }
  private async resolveBuild(milestone: string) {
    const platform = this.platform()
    const kernel = browserKernelBuildInfoSchema.parse(await this.source!.resolve(milestone, platform))
    if (kernel.milestone !== milestone || kernel.platform !== platform) throw new Error('下载的内置浏览器版本不符，请稍后重试')
    return kernel
  }
  private async download(milestone: string) {
    if (!this.source) throw new Error('内置浏览器内核尚未安装')
    if ((await this.manualMilestones()).has(milestone)) return this.located(milestone)
    const kernel = await this.resolveBuild(milestone)
    return this.fetchAndInstall(kernel, { progress: true, keep: [kernel.build] })
  }
  /** 记下这个大版本的程序位置；手写的 `executable` 保留，旧格式里自己下载的构建换成按版本记录。 */
  private async record(milestone: string, program: string) {
    const file = await this.readFile().catch(() => null)
    const kernels = { ...(file?.kernels ?? {}) }
    let manual: string | undefined
    if (file?.executable) {
      const build = this.managedBuildOf(file.executable)
      if (build === null) manual = file.executable
      else kernels[milestoneOfBuild(build)] ??= file.executable
    }
    kernels[milestone] = program
    await this.writeKernelFile({ ...(manual && { executable: manual }), kernels })
  }
  private async writeKernelFile(file: KernelFile) {
    const temporary = `${this.kernelFile}.${process.pid}.tmp`
    await writeFile(temporary, JSON.stringify(file))
    await rename(temporary, this.kernelFile)
  }
  /**
   * 下载、校验、解压、试运行，再原子记进 `browser-kernel.json`，最后删掉不再用的构建（`keep` 和各版本当前的构建留着）。
   * 压缩包先写在 `.partial-<构建号>`，中断后下次从断点续传；校验失败时删掉重下。
   */
  private async fetchAndInstall(kernel: BrowserKernelBuild, options: InstallOptions) {
    const report = (state: KernelProgressBody) => options.progress && this.report({ milestone: kernel.milestone, ...state } as KernelProgress)
    const started = Date.now()
    const cancel = new AbortController()
    this.cancels.set(kernel.milestone, cancel)
    try {
      return await this.fetchAndInstallWith(kernel, options, report, started, cancel.signal)
    } finally {
      if (this.cancels.get(kernel.milestone) === cancel) this.cancels.delete(kernel.milestone)
    }
  }
  private async fetchAndInstallWith(
    kernel: BrowserKernelBuild,
    options: InstallOptions,
    report: (state: KernelProgressBody) => unknown,
    started: number,
    cancel: AbortSignal
  ) {
    const source = this.source!
    await mkdir(this.kernelsDirectory, { recursive: true })
    const partialName = `.partial-${kernel.build}`
    const partial = path.join(this.kernelsDirectory, partialName)
    // 中途退出留下的临时目录，以及这个大版本旧构建的断点；别的大版本的断点留着，下次接着下。
    for (const entry of await readdir(this.kernelsDirectory)) {
      if (!entry.startsWith('.') || entry === partialName) continue
      const otherMilestone = entry.startsWith('.partial-') && milestoneOfBuild(entry.slice('.partial-'.length)) !== kernel.milestone
      if (!otherMilestone) await rm(path.join(this.kernelsDirectory, entry), { recursive: true, force: true })
    }
    let existing = (await stat(partial).catch(() => null))?.size ?? 0
    if (existing > kernel.size) {
      await rm(partial, { force: true })
      existing = 0
    }
    source.log?.('info', 'browser_kernel.download_started', `${kernel.build} ${kernel.size}${existing ? ` from ${existing}` : ''}`)
    const needed = kernel.size - existing + kernel.size * EXTRACTED_RATIO
    const free = await (this.options.freeSpace ?? freeSpace)(this.kernelsDirectory)
    if (free < needed) {
      source.log?.('warn', 'browser_kernel.disk_full', `${needed} ${free}`)
      throw new Error(`磁盘空间不足：内置浏览器需要约 ${megabytes(needed)} MB，当前可用 ${Math.floor(free / 1024 / 1024)} MB`)
    }
    report({ status: 'downloading', received: existing, total: kernel.size })
    const target = path.join(this.kernelsDirectory, kernel.build)
    const program = path.join(target, ...kernel.executable.split('/'))
    const staging = await mkdtemp(path.join(this.kernelsDirectory, '.download-'))
    try {
      await this.fetchWithRetry(kernel, partial, (received) => report({ status: 'downloading', received, total: kernel.size }), cancel)
      report({ status: 'installing' })
      const extracted = path.join(staging, 'files')
      const failed = (detail: string) => source.log?.('warn', 'browser_kernel.command_failed', detail)
      await extractZip(partial, extracted, '解压内置浏览器失败，请重试', failed)
      // 压缩包里只有一层 `solibrowser-<平台>/`，程序路径从它开始。
      const folder = kernel.executable.split('/')[0]!
      const unpacked = await readdir(extracted)
      if (unpacked.length !== 1 || unpacked[0] !== folder) throw new Error('下载的内置浏览器内容有误，请稍后重试')
      await prepareUnpacked(path.join(extracted, folder), failed)
      // 先确认能运行、版本对得上，再换上去：坏的内核不进 browser-kernel.json。
      const described = await describeFingerprintBrowser(
        await resolveFingerprintExecutable(path.join(extracted, ...kernel.executable.split('/'))),
        { requireSignedFirefox: kernel.engine === 'gecko' }
      )
      const matches = described.engine === 'gecko'
        ? kernel.engine === 'gecko' && described.firefoxVersion === kernel.version && described.revision === kernel.milestone &&
          described.platform === 'macos' && described.arch === 'arm64'
        : kernel.engine === 'chromium' && described.chromiumVersion === kernel.version
      if (!matches) throw new Error('下载的内置浏览器版本不符，请稍后重试')
      // An explicit local-to-published switch may only activate a new target; never erase a fallback build.
      if (options.beforeActivate) await options.beforeActivate()
      else await rm(target, { recursive: true, force: true })
      await rename(extracted, target)
      await rm(partial, { force: true })
    } catch (error) {
      source.log?.('warn', 'browser_kernel.download_failed', messageOf(error))
      throw error
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
    await this.record(kernel.milestone, program)
    await this.prune(options.keep)
    source.log?.('info', 'browser_kernel.installed', `${kernel.build} ${Date.now() - started}ms`)
    return resolveFingerprintExecutable(program)
  }
  /** 重试同一版本的 GitHub 附件。续传始终核对最初取得的大小和摘要。 */
  private async fetchWithRetry(kernel: BrowserKernelBuild, partial: string, progress: (received: number) => void, cancel: AbortSignal) {
    const source = this.source!
    const attempts = this.options.download?.attempts ?? DOWNLOAD_ATTEMPTS
    const delay = this.options.download?.delay ?? retryDelay
    const stall = this.options.download?.stall ?? DOWNLOAD_STALL_TIMEOUT
    for (let attempt = 1; ; attempt++) {
      try {
        if (cancel.aborted) throw new KernelDownloadCancelled()
        return await fetchArchive(source, kernel, partial, progress, stall, cancel)
      } catch (error) {
        if (cancel.aborted) throw new KernelDownloadCancelled()
        if (!(error instanceof DownloadError && error.retry) || attempt >= attempts) throw error
        source.log?.('warn', 'browser_kernel.download_retry', `${kernel.build} ${attempt} ${error.message}`)
        await new Promise((resolve) => setTimeout(resolve, delay(attempt)))
        if (cancel.aborted) throw new KernelDownloadCancelled()
      }
    }
  }
  /** 删掉 `keep` 和各版本当前构建以外的构建；正在运行的旧内核删不掉时留到下次。 */
  private async prune(keep: string[]) {
    const current = [...(await this.entries(false).catch(() => new Map<string, string>())).values()]
      .map((executable) => this.managedBuildOf(executable))
      .filter((build): build is string => build !== null)
    for (const entry of await readdir(this.kernelsDirectory).catch(() => [])) {
      if (keep.includes(entry) || current.includes(entry) || entry.startsWith('.')) continue
      await rm(path.join(this.kernelsDirectory, entry), { recursive: true, force: true }).catch(() => undefined)
    }
  }
  /** 自动更新开着时，后台检查到新构建就下载换上；关着时只记下有新构建，等用户在设置里更新。 */
  get autoUpdate() {
    return this.options.autoUpdate?.get() ?? true
  }
  setAutoUpdate(enabled: boolean) {
    this.options.autoUpdate?.set(enabled)
    if (enabled) void this.background()
  }
  /**
   * 查各个自己下载的版本在后台的当前构建，返回有新构建的版本。单个版本查不到时跳过；
   * 全都查不到（离线）时 `strict` 才报错（设置里点“检查更新”）。
   */
  private async checkBuilds(strict = false) {
    const source = this.source
    if (!source) throw new Error('未连接服务器，无法检查更新')
    const platform = this.platform()
    const outdated: string[] = []
    let failure: unknown
    let checked = 0
    for (const milestone of (await this.entries()).keys()) {
      const current = await this.managedBuild(milestone)
      if (current === null || !(await this.available(milestone))) continue
      const kernel = await source.resolve(milestone, platform).catch((error: unknown) => {
        failure ??= error
        source.log?.('warn', 'browser_kernel.check_failed', `${milestone} ${messageOf(error)}`)
        return null
      })
      if (!kernel) continue
      checked++
      this.latest.set(milestone, kernel.build)
      if (kernel.build !== current) outdated.push(milestone)
      this.changed(milestone)
    }
    if (strict && failure && !checked) throw failure
    this.checkedAt = Date.now()
    return outdated
  }
  /** 设置里的“检查更新”：查到新构建时，开着自动更新就在后台换上（不显示进度），关着只标出来。 */
  async check() {
    const outdated = await this.checkBuilds(true)
    if (this.autoUpdate) for (const milestone of outdated) void this.update(milestone).catch(() => undefined)
  }
  /** 设置里点了下载：和打开浏览器时一样显示进度，失败记下原因；不等它装好。 */
  startInstall(milestone: string) {
    void this.waitInstall(milestone).catch(() => undefined)
  }
  /** 设置里点了更新：换成后台这个版本的当前构建，显示进度。正在运行的浏览器继续用旧构建。 */
  startUpdate(milestone: string) {
    void this.wait(milestone, this.update(milestone, true).then(() => this.located(milestone))).catch(() => undefined)
  }
  /** 停下这个版本正在进行的下载；已下载的部分留着，下次接着下。没有下载时什么都不做。 */
  cancel(milestone: string) {
    this.cancels.get(milestone)?.abort()
  }
  /** 只有本机选择器登记的路径能在此解除。环境变量和手写路径始终归用户管理。 */
  private async registeredFirefox(milestone: string) {
    const selected = this.options.local?.get()[milestone]
    if (!isFirefoxKernel(milestone) || !selected || this.managedBuildOf(selected) !== null) return
    const underlying = (await this.entries(false)).get(milestone)
    if (underlying && (underlying === process.env.SOLIPAW_BROWSER_EXECUTABLE || this.managedBuildOf(underlying) === null)) return
    return selected
  }

  /** Settings never removes an external executable. Switch only after a verified managed install succeeds. */
  async manageRegisteredFirefox(milestone: string, action: 'unregisterLocal' | 'usePublished') {
    if (this.installing.has(milestone) || this.updating.has(milestone)) throw new Error('此版本正在下载，请稍后重试')
    const local = this.options.local
    const expected = local?.get()[milestone]
    if (!expected || !local || !isFirefoxKernel(milestone)) throw new Error('此内核不是可移除的本机登记')
    const ensureIdle = async (target?: string) => {
      if (await this.registeredFirefox(milestone) !== expected) throw new Error('本机内核登记已变更，请刷新后重试')
      const processes = await this.processes()
      if (this.running(processes, path.dirname(expected)) || (target && this.running(processes, target)))
        throw new Error('有浏览器正在使用此版本，请关闭后重试')
    }
    const work = this.exclusive(async () => {
      await ensureIdle()
      if (action === 'usePublished') {
        const platform = this.platform()
        const versions = await this.source?.list?.()
        if (!versions?.some((v) => v.milestone === milestone && v.engine === 'gecko' && v.platforms.includes(platform)))
          throw new Error('当前平台没有此版本的发布包')
        const kernel = await this.resolveBuild(milestone)
        if (kernel.engine !== 'gecko') throw new Error('下载的内置浏览器版本不符，请稍后重试')
        const target = path.join(this.kernelsDirectory, kernel.build)
        await ensureIdle(target)
        const existingTarget = await stat(target).then(() => true, (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return false
          throw error
        })
        if (existingTarget) {
          // Reuse only our recorded, verified fallback. Do not replace or delete an unknown existing directory.
          const program = path.join(target, ...kernel.executable.split('/'))
          if ((await this.entries(false)).get(milestone) !== program || await realpath(program).catch(() => null) !== program)
            throw new Error('发布版目录已存在，未覆盖；请检查内核目录后重试')
          forgetFingerprintBrowser(program)
          const verified = await describeFingerprintBrowser(await resolveFingerprintExecutable(program), { requireSignedFirefox: true })
          if (verified.engine !== 'gecko' || verified.revision !== milestone || verified.firefoxVersion !== kernel.version ||
              verified.platform !== 'macos' || verified.arch !== 'arm64')
            throw new Error('下载的内置浏览器版本不符，请稍后重试')
          await ensureIdle(target)
        } else {
          // Other previous builds may still have running sessions; leave pruning to normal cleanup.
          const keep = await readdir(this.kernelsDirectory).catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return []
            throw error
          })
          await this.fetchAndInstall(kernel, {
            progress: true, keep: [...keep, kernel.build], beforeActivate: () => ensureIdle(target),
          })
        }
        this.latest.set(milestone, kernel.build)
      } else {
        this.latest.delete(milestone)
      }
      const entries = { ...local.get() }
      if (entries[milestone] !== expected) throw new Error('本机内核登记已变更，请刷新后重试')
      delete entries[milestone]
      local.set(entries)
      this.failure.delete(milestone)
    })
    this.updating.set(milestone, work)
    try {
      if (action === 'usePublished') await this.wait(milestone, work.then(() => ''))
      else await work
    } finally {
      this.updating.delete(milestone)
      this.progress.delete(milestone)
      this.changed(milestone)
    }
  }
  /** 只解除当前生效、写在应用配置文件中的手动路径。 */
  private async fileRegistration(file: KernelFile, milestone: string) {
    const override = process.env.SOLIPAW_BROWSER_EXECUTABLE
    if (override && await this.manualMilestone(override) === milestone) return
    if (this.options.local?.get()[milestone]) return
    if (file.executable && this.managedBuildOf(file.executable) === null && await this.manualMilestone(file.executable) === milestone)
      return { field: 'executable' as const, program: file.executable }
    const program = file.kernels?.[milestone]
    if (program && this.managedBuildOf(program) === null) return { field: 'kernels' as const, program }
  }
  async unregisterFile(milestone: string) {
    await this.exclusive(async () => {
      const file = await this.readFile()
      const registration = file && await this.fileRegistration(file, milestone)
      if (!file || !registration) throw new Error('本机内核登记已变更，请刷新后重试')
      await this.ensureIdle(milestone, await programDirectory(registration.program))
      if (registration.field === 'executable') delete file.executable
      else if (file.kernels) delete file.kernels[milestone]
      await this.writeKernelFile(file)
      this.failure.delete(milestone)
      this.latest.delete(milestone)
      this.changed(milestone)
    })
  }
  /** 删掉这个版本自己下载的内核。手写位置、环境变量指定的不能删；正在下载或有浏览器在用时拒绝。 */
  async remove(milestone: string) {
    const build = await this.exclusive(async () => {
      const build = await this.managedBuild(milestone)
      if (build === null) throw new Error('此版本并非自动下载，无法在此删除')
      await this.ensureIdle(milestone, path.join(this.kernelsDirectory, build))
      await this.forget(milestone, build)
      return build
    })
    this.failure.delete(milestone)
    this.latest.delete(milestone)
    this.changed(milestone)
    this.source?.log?.('info', 'browser_kernel.removed', build)
  }
  /** 删掉本机文件后按后台当前构建重新下载，显示进度。 */
  async reinstall(milestone: string) {
    await this.remove(milestone)
    this.startInstall(milestone)
  }
  /** 删掉各版本当前构建以外的旧构建；还有浏览器在用的留着。 */
  async clean() {
    await this.exclusive(async () => {
      const processes = await this.processes()
      const builds = await readdir(this.kernelsDirectory).catch(() => [] as string[])
      await this.prune(builds.filter((build) => this.running(processes, path.join(this.kernelsDirectory, build)) > 0))
    })
  }
  /** 系统文件管理器里要显示的位置：版本的内核目录（手写位置是程序本身），省略时是存放所有内核的目录。 */
  async location(milestone?: string) {
    if (milestone === undefined) {
      await mkdir(this.kernelsDirectory, { recursive: true })
      return this.kernelsDirectory
    }
    const build = await this.managedBuild(milestone)
    if (build !== null) return path.join(this.kernelsDirectory, build)
    return this.located(milestone)
  }
  async setWidevine(mode: WidevineSetting['mode'], directory?: string) {
    if (!this.options.widevine) throw new Error('本机不支持外部组件设置')
    const setting = { mode, directory }
    if (mode === 'custom' && !(await resolveWidevine(setting, this.dataDirectory)))
      throw new Error('请选择包含可信且匹配本机架构的 WidevineCdm 目录')
    this.options.widevine.set(setting)
  }
  async widevinePath() {
    const setting = this.options.widevine?.get()
    if (!setting) return
    const selected = await resolveWidevine(setting, this.dataDirectory, true)
    if (!selected && setting.mode === 'custom') throw new Error('自定义 Widevine 组件不可用，请重新选择目录')
    return selected?.directory
  }
  /** 设置 → 浏览器 → 内置内核：已安装的和后台能提供的版本、占用、在用的浏览器和上次检查的结果。 */
  async overview(): Promise<KernelOverview> {
    const platform = browserKernelPlatformOf(process.platform, process.arch)
    const remote = this.source?.list ? await this.source.list().catch(() => []) : []
    const processes = await this.processes()
    const supported: string[] = []
    const versions = new Map<string, KernelVersionInfo>()
    const base = (milestone: string, chromium: string, available: boolean): KernelVersionInfo => ({
      milestone, chromium, available, installed: null,
      latest: this.latest.get(milestone) ?? null, running: 0, error: this.failure.get(milestone) ?? null,
    })
    for (const version of remote)
      if (platform && this.source && version.platforms.includes(platform))
        versions.set(version.milestone, { ...base(version.milestone, '', true), ...displayVersion(version.milestone, version.version) })
    const current = new Set<string>()
    for (const executable of (await this.entries(false).catch(() => new Map<string, string>())).values()) {
      const build = this.managedBuildOf(executable)
      if (build) current.add(build)
    }
    const file = await this.readFile().catch(() => null)
    for (const [milestone, executable] of await this.entries().catch(() => new Map<string, string>())) {
      const registered = await this.registeredFirefox(milestone)
      const fileRegistered = file && await this.fileRegistration(file, milestone)
      const registration = {
        ...(registered && { localRegistration: true as const }),
        ...(fileRegistered?.program === executable && { fileRegistration: true as const }),
      }
      if (!(await this.available(milestone))) {
        if (registration.localRegistration || registration.fileRegistration) {
          const published = versions.get(milestone)
          versions.set(milestone, {
            ...(published ?? base(milestone, '', false)), ...registration,
            running: this.running(processes, path.dirname(executable)),
          })
        }
        continue
      }
      const build = await this.managedBuild(milestone)
      if (this.options.widevine && !isFirefoxKernel(milestone) &&
          await resolveFingerprintExecutable(executable).then(supportsSharedWidevine).catch(() => false)) supported.push(milestone)
      const version = await this.installedVersion(milestone, build, versions.get(milestone)?.chromium ?? '')
      const folder = build ? path.join(this.kernelsDirectory, build) : await programDirectory(executable)
      versions.set(milestone, {
        ...base(milestone, version.chromium, versions.has(milestone)), ...version,
        ...registration,
        installed: { build, bytes: build ? await this.sizeOf(build) : 0, managed: build !== null },
        running: this.running(processes, folder),
      })
    }
    let bytes = 0
    const stale = { count: 0, bytes: 0 }
    for (const entry of await readdir(this.kernelsDirectory).catch(() => [] as string[])) {
      if (entry.startsWith('.')) continue
      const size = await this.sizeOf(entry)
      bytes += size
      if (!current.has(entry)) {
        stale.count++
        stale.bytes += size
      }
    }
    const setting = this.options.widevine?.get()
    const cdm = setting && await resolveWidevine(setting, this.dataDirectory)
    return {
      ...(setting && { widevine: {
        supported, mode: setting.mode, arch: process.arch,
        ...(cdm && { version: cdm.version, source: cdm.source }),
      } }),
      directory: this.kernelsDirectory, bytes, stale, autoUpdate: this.autoUpdate, checkedAt: this.checkedAt,
      versions: [...versions.values()].sort((a, b) => Number(b.milestone.slice(1)) - Number(a.milestone.slice(1))),
    }
  }
  private async ensureIdle(milestone: string, directory: string) {
    const processes = await this.processes()
    if (this.installing.has(milestone) || this.updating.has(milestone)) throw new Error('此版本正在下载，请稍后重试')
    if (this.running(processes, directory) > 0)
      throw new Error('有浏览器正在使用此版本，请关闭后重试')
  }
  /**
   * 先把构建目录改名（Windows 上程序还在用时改不了名，就此报错），再从 `browser-kernel.json` 去掉，最后删目录：
   * 中途失败不会留下指向半个目录的记录；删不完的 `.removing-` 目录下次下载时清掉。
   */
  private async forget(milestone: string, build: string) {
    const folder = path.join(this.kernelsDirectory, build)
    const removing = path.join(this.kernelsDirectory, `.removing-${build}`)
    await rm(removing, { recursive: true, force: true })
    await rename(folder, removing).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw new Error('有浏览器正在使用此版本，请关闭后重试')
    })
    const file = await this.readFile().catch(() => null)
    const kernels = { ...(file?.kernels ?? {}) }
    delete kernels[milestone]
    const manual = file?.executable && this.managedBuildOf(file.executable) !== build ? file.executable : undefined
    await this.writeKernelFile({ ...(manual && { executable: manual }), kernels })
    this.sizes.delete(build)
    await rm(removing, { recursive: true, force: true }).catch(() => undefined)
  }
  /** 构建目录占的字节数；构建装好后不再变，算一次记下。 */
  private async sizeOf(build: string) {
    let size = this.sizes.get(build)
    if (size === undefined) {
      size = await directorySize(path.join(this.kernelsDirectory, build))
      this.sizes.set(build, size)
    }
    return size
  }
  private processes() {
    return (this.options.processes ?? browserProcesses)()
  }
  /** 程序在 `folder` 里的浏览器主进程个数。 */
  private running(processes: string[], folder: string) {
    const fold = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value)
    const prefix = fold(folder + path.sep)
    return processes.filter((line) => fold(line).startsWith(prefix)).length
  }
  /** 同时到达的读取共用一次请求；结果不保留，下次编辑或启动再读，目录改了立刻生效。 */
  private loadingGpus: Promise<FingerprintGpu[]> | null = null
  /** 数据库里的 GPU，各个大版本通用；读不到时抛出，不退回任何本机数据。 */
  async gpus(): Promise<FingerprintGpu[]> {
    if (!this.source?.gpus) throw new Error('未连接服务器，无法获取 GPU 目录')
    this.loadingGpus ??= this.source.gpus().finally(() => (this.loadingGpus = null))
    return this.loadingGpus
  }
  /**
   * Chromium 配置声称别的系统时才用到 GPU 目录（检查和隐藏扩展）。Firefox 启动只读保存的配置。
   * 判断必须和 engine 的 `kernelFingerprintConfig` 一致（`fingerprintClaimedOs`，看 `config.os`），
   * 内核都跑在这台电脑上，内核所在的系统就是本机系统。
   */
  async gpusFor(config: FingerprintConfig): Promise<FingerprintGpu[] | undefined> {
    const host = hostFingerprintPlatform()
    return host && fingerprintClaimedOs(config, host) !== host ? this.gpus() : undefined
  }
  async catalog(milestone?: string) {
    const described = await describeFingerprintBrowser(await this.executable(milestone))
    const device = await loadFingerprintCatalog(described)
    if (described.engine !== 'gecko') return withCatalogGpus(device, await this.gpus())
    // Firefox 允许手动填写。离线时仍可编辑、自定义和启动已有配置。
    if (!described.webglMetadata || !this.source?.gpus) return { ...device, gpus: [] }
    const entries = await this.gpus().catch(() => {
      this.source?.log?.('warn', 'browser_kernel.gpu_catalog_unavailable', described.revision)
      return []
    })
    // Firefox 的目标桌面系统由编辑器选择。不要按宿主芯片剔除 Intel Mac、Windows 或 Linux 的型号。
    if (firefoxDesktopTargets(described)) return { ...device, gpus: entries.filter((gpu) => fingerprintIsDesktopOs(gpu.platform)) }
    return { ...device, gpus: entries.filter((gpu) =>
      gpu.platform === described.platform && fingerprintGpuUsable(gpu, described)) }
  }
  async validate(config: FingerprintConfig, proxyPassword?: string, milestone?: string, launchArgs?: readonly string[]) {
    await validateFingerprintConfig(await this.executable(milestone), config, proxyPassword, isFirefoxKernel(milestone) ? undefined : await this.gpusFor(config), launchArgs)
  }
  checkProxy = (proxy?: Parameters<typeof probeProxyExit>[0]) => probeProxyExit(proxy)
}

/** 用户在设置里停下了下载：不算失败，已下载的部分留着续传。 */
export class KernelDownloadCancelled extends Error {
  override name = 'KernelDownloadCancelled'
  constructor() {
    super('已取消下载')
  }
}

/** 目录里所有文件的字节数（不跟符号链接）；目录不存在时是 0。 */
async function directorySize(directory: string): Promise<number> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  let total = 0
  for (const entry of entries) {
    const target = path.join(directory, entry.name)
    if (entry.isDirectory()) total += await directorySize(target)
    else if (entry.isFile()) total += (await stat(target).catch(() => null))?.size ?? 0
  }
  return total
}

/**
 * 这台电脑上正在运行的浏览器主进程（命令行以程序路径开头）；Chromium 的子进程带 `--type=`，不算。
 * 读不到进程列表时当作没有。
 */
async function browserProcesses(): Promise<string[]> {
  try {
    if (process.platform === 'win32') {
      const script = "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -notlike '*--type=*' } | ForEach-Object { $_.ExecutablePath }"
      const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        maxBuffer: 16 * 1024 * 1024, windowsHide: true,
      })
      return stdout.split(/\r?\n/).filter(Boolean)
    }
    const { stdout } = await execute('ps', ['-A', '-o', 'command='], { maxBuffer: 16 * 1024 * 1024 })
    return stdout.split('\n').filter((line) => line && !line.includes('--type='))
  } catch {
    return []
  }
}

/** 已经下载的部分重新算一遍摘要，接着往后下。 */
async function hashExisting(file: string, hash: ReturnType<typeof createHash>) {
  let size = 0
  for await (const chunk of createReadStream(file) as AsyncIterable<Buffer>) {
    size += chunk.length
    hash.update(chunk)
  }
  return size
}

/** 下载压缩包失败；`retry` 表示断开一类的问题，接着已经下载的部分再试可能就好了。 */
class DownloadError extends Error {
  constructor(
    message: string,
    readonly retry: boolean
  ) {
    super(message)
  }
}

/**
 * 边下边算 sha256，大小或摘要不对就删掉（下次从头下）；网络中断、连接卡住 `stall` 毫秒没有数据时留着，带 Range 续传。
 * 服务器不支持续传（返回 200）时从头写。
 */
async function fetchArchive(
  source: BrowserKernelSource,
  kernel: BrowserKernelBuild,
  file: string,
  progress: (received: number) => void,
  stall: number,
  cancel?: AbortSignal
) {
  const url = `${browserKernelReleaseUrl(kernel)}/${kernel.file}`
  let hash = createHash('sha256')
  let size = await hashExisting(file, hash).catch(() => 0)
  // 这次是接着旧的部分下的：最后校验不对可能是旧的部分坏了，删掉从头再下一次值得。
  const resume = size > 0
  const corrupt = async (message: string, retry = false) => {
    await rm(file, { force: true })
    return new DownloadError(message, retry)
  }
  if (size < kernel.size) {
    const stalled = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => stalled.abort(new Error('stalled')), stall)
    }
    alive()
    try {
      const response = await source
        .fetch(url, { ...(resume && { headers: { range: `bytes=${size}-` } }), signal: cancel ? AbortSignal.any([stalled.signal, cancel]) : stalled.signal })
        .catch(() => {
          throw new DownloadError('下载内置浏览器失败，请检查网络后重试', true)
        })
      if (!response.ok || !response.body) {
        source.log?.('warn', 'browser_kernel.download_http', String(response.status))
        const retry = !response.ok ? response.status >= 500 || response.status === 408 || response.status === 429 : true
        throw new DownloadError('下载内置浏览器失败，请稍后重试', retry)
      }
      const resumed = resume && response.status === 206
      if (resumed && !response.headers.get('content-range')?.startsWith(`bytes ${size}-`))
        throw await corrupt('下载内置浏览器中断，请重试', true)
      if (!resumed) {
        hash = createHash('sha256')
        size = 0
      }
      let percent = Math.floor((size * 100) / kernel.size)
      const measure = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          alive()
          size += chunk.length
          if (size > kernel.size) return done(new Error('下载的内置浏览器大小不符，请重试'))
          hash.update(chunk)
          // 每 1% 报一次，不按数据块刷屏。
          const next = Math.floor((size * 100) / kernel.size)
          if (next > percent) {
            percent = next
            progress(size)
          }
          done(null, chunk)
        },
      })
      await pipeline(
        Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
        measure,
        createWriteStream(file, { flags: resumed ? 'a' : 'w' })
      ).catch(async (error: unknown) => {
        throw error instanceof Error && error.message.includes('大小不符') ?
            await corrupt(error.message)
          : new DownloadError('下载内置浏览器中断，请重试', true)
      })
    } finally {
      clearTimeout(timer)
    }
  }
  if (size !== kernel.size || hash.digest('hex') !== kernel.sha256) throw await corrupt('下载的内置浏览器校验失败，请重试', resume)
}

/**
 * 解压后、第一次运行前：macOS 去掉隔离属性（带着它 Gatekeeper 会拦）；Windows 给 `ALL RESTRICTED APPLICATION PACKAGES`
 * 读权限：Chrome 的安装器会设，zip 解到用户目录没有，网络服务的沙箱进程起不来，Chrome 会静默退回无沙箱。
 * 做法同 solibrowser 的 `tools/fetch-browser.mjs` 和 `tools/sandbox-acl.mjs`。
 */
async function prepareUnpacked(directory: string, failed: (detail: string) => void) {
  if (process.platform === 'darwin') await execute('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', directory]).catch(() => undefined)
  else if (process.platform === 'win32')
    await execute(windowsTool('icacls'), [directory, '/grant', '*S-1-15-2-2:(OI)(CI)(RX)', '/T', '/C', '/Q'], { maxBuffer: 1024 * 1024 }).catch(
      (error: unknown) => {
        failed(commandFailure('icacls', error))
        throw new Error('设置内置浏览器的访问权限失败，请重试')
      }
    )
}

