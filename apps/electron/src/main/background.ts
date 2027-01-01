import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { closeActions, type BackgroundSettings } from '@solipaw/api/desktop/bridge'

const fileSchema = z.strictObject({ version: z.literal(1), preventSleep: z.boolean(), closeAction: z.enum(closeActions) })
export const BACKGROUND_FILENAME = 'background.json'
/** 第一次关窗口时问一次；阻止休眠默认关（笔记本上耗电），由用户在设置 → 常规里打开。 */
export const DEFAULT_BACKGROUND: BackgroundSettings = { preventSleep: false, closeAction: 'ask' }

export class BackgroundStore {
  private readonly filename: string
  constructor(private readonly directory: string) {
    this.filename = path.join(directory, BACKGROUND_FILENAME)
  }
  async read(): Promise<BackgroundSettings | null> {
    try {
      const contents = await readFile(this.filename, 'utf8')
      if (contents.length > 1024) return null
      const { preventSleep, closeAction } = fileSchema.parse(JSON.parse(contents))
      return { preventSleep, closeAction }
    } catch {
      // 只是本机偏好，缺失或损坏时用默认值。
      return null
    }
  }
  async write(settings: BackgroundSettings): Promise<void> {
    await mkdir(this.directory, { recursive: true })
    await writeFile(`${this.filename}.tmp`, JSON.stringify({ version: 1, ...settings }), { mode: 0o600 })
    await rename(`${this.filename}.tmp`, this.filename)
  }
}

type PowerSaveBlocker = { start(type: 'prevent-app-suspension'): number; stop(id: number): void }

/**
 * 后台运行相关的本机偏好，由 main 持有：
 * - `preventSleep`：打开时用 prevent-app-suspension 阻止系统空闲休眠（屏幕仍可关），已经打开的浏览器可以继续使用；
 *   合上笔记本盖子等用户主动的休眠不受影响。
 * - `closeAction`：点窗口关闭按钮时缩小到托盘/菜单栏、退出，或每次询问（询问框勾“不再提示”会存成前两种之一）。
 */
export class BackgroundController {
  private current: BackgroundSettings = DEFAULT_BACKGROUND
  private blocker: number | null = null
  private writes: Promise<void> = Promise.resolve()
  constructor(private readonly options: { store: Pick<BackgroundStore, 'read' | 'write'>; powerSaveBlocker: PowerSaveBlocker }) {}
  async initialize() {
    this.current = (await this.options.store.read()) ?? DEFAULT_BACKGROUND
    this.apply()
  }
  get settings(): BackgroundSettings {
    return { ...this.current }
  }
  set(raw: unknown): Promise<BackgroundSettings> {
    const patch = backgroundPatch(raw)
    this.current = { ...this.current, ...patch }
    this.apply()
    const next = this.settings
    // 写盘按提交顺序排队，较慢的旧写入不会覆盖新的选择。
    const write = () => this.options.store.write(next)
    const pending = this.writes.then(write, write)
    this.writes = pending.catch(() => undefined)
    return pending.then(() => next)
  }
  dispose() {
    if (this.blocker !== null) this.options.powerSaveBlocker.stop(this.blocker)
    this.blocker = null
  }
  private apply() {
    if (this.current.preventSleep && this.blocker === null) this.blocker = this.options.powerSaveBlocker.start('prevent-app-suspension')
    else if (!this.current.preventSleep) this.dispose()
  }
}

/** 页面给的修改只认这两个字段。 */
export function backgroundPatch(raw: unknown): Partial<BackgroundSettings> {
  const parsed = z.strictObject({ preventSleep: z.boolean().optional(), closeAction: z.enum(closeActions).optional() }).safeParse(raw)
  if (!parsed.success) throw new Error('不支持的设置')
  const { preventSleep, closeAction } = parsed.data
  return { ...(preventSleep === undefined ? {} : { preventSleep }), ...(closeAction === undefined ? {} : { closeAction }) }
}
