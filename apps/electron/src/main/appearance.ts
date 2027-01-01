import { isAppearanceMode, type AppearanceMode } from '@solipaw/api/desktop/bridge'
import {
  appearanceSchema, validateCustomColors, defaultAppearancePreferences, getAppearanceTokens, parseAppearancePreferences, resolveAppearanceMode,
  type AppearancePreferences,
} from '@solipaw/contracts/appearance-preferences'
import type { AppearanceStore } from './appearance-store'

export type WindowColors = { background: string; surface: string; foreground: string }

type NativeTheme = {
  themeSource: AppearanceMode
  readonly shouldUseDarkColors: boolean
  on(event: 'updated', listener: () => void): unknown
  removeListener(event: 'updated', listener: () => void): unknown
}

/**
 * 外观模式由 main 持有：设置 nativeTheme.themeSource 后 renderer 的 prefers-color-scheme 随之变化，
 * 窗口底色、Windows 标题栏按钮颜色同步更新。
 */
export class AppearanceController {
  private current: AppearancePreferences = defaultAppearancePreferences
  private writes: Promise<void> = Promise.resolve()
  private readonly update = () => this.options.publish(this.colors)
  constructor(
    private readonly options: {
      store: Pick<AppearanceStore, 'read' | 'write'>
      nativeTheme: NativeTheme
      publish(colors: WindowColors): void
    }
  ) {}
  async initialize(cookie?: string) {
    const stored = await this.options.store.read()
    this.current = stored ?? parseAppearancePreferences(cookie)
    this.options.nativeTheme.themeSource = this.mode
    this.options.nativeTheme.on('updated', this.update)
  }
  get preferences() {
    return this.current
  }
  get mode() {
    return this.current.mode
  }
  get resolved(): 'light' | 'dark' {
    return resolveAppearanceMode(this.mode, this.options.nativeTheme.shouldUseDarkColors)
  }
  get colors(): WindowColors {
    const tokens = getAppearanceTokens(this.current, this.resolved)
    return { background: tokens['--sidebar'], surface: tokens['--background'], foreground: tokens['--foreground'] }
  }
  set(raw: unknown): Promise<void> {
    if (!isAppearanceMode(raw)) throw new Error('不支持的外观')
    return this.save({ ...this.current, mode: raw })
  }
  save(raw: unknown): Promise<void> {
    const value = appearanceSchema.parse(raw)
    if (!validateCustomColors(value).valid) throw new Error('外观颜色配置无效')
    this.current = value
    this.options.nativeTheme.themeSource = value.mode
    this.update()
    const write = () => this.options.store.write(value)
    const pending = this.writes.then(write, write)
    this.writes = pending.catch(() => undefined)
    return pending
  }
  dispose() {
    this.options.nativeTheme.removeListener('updated', this.update)
  }
}
