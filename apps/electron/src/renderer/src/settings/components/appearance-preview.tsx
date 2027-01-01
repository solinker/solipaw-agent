import type { CSSProperties, ReactNode } from 'react'
import {
  FingerprintIcon,
  PlusIcon,
  NetworkIcon,
  PuzzleIcon,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@solipaw/ui/lib/utils'
import { LaunchIndicator } from '@solipaw/ui/components/launch-mark'
import { useLocale } from '@/i18n/locale-provider'
import { getAppearanceTokens, type AppearanceMode, type AppearancePreferences } from '@solipaw/contracts/appearance-preferences'
import { ThemeBackdrop } from '@/components/theme-atmosphere'

/**
 * 外观页的两种预览，都用一套外观自己的变量画（不碰页面根节点）：
 * - `WorkbenchPreview`：缩小的工作台（侧栏、圆角内容卡片、配置列表），颜色、字体、字号、圆角都跟着这套外观；
 * - `ThemeThumb`：主题卡片和显示模式里的小缩略图，只有色块。
 * Tailwind 的颜色、字号、圆角类都是 `@theme inline`，直接读 `--background` 这类变量，所以把变量写在预览元素的
 * style 上，里面照常用类名即可。预览里不放 `dark:` 变体和共享控件（它们看的是页面根节点的明暗），只用纯色块和文字。
 * 示例文案是编出来的工作场景，不取真实站点。
 */
export function appearanceStyle(preferences: AppearancePreferences, mode: AppearanceMode): CSSProperties {
  return { ...getAppearanceTokens(preferences, mode), colorScheme: mode } as CSSProperties
}

function SidebarRow({ icon: Icon, active, children }: { icon?: LucideIcon; active?: boolean; children: ReactNode }) {
  return (
    <div className={cn('flex h-7 min-w-0 items-center gap-2 rounded-md px-2', active && 'bg-sidebar-accent text-sidebar-accent-foreground font-medium')}>
      {Icon ? <Icon className="size-3.5 shrink-0 opacity-80" /> : null}
      <span className="truncate">{children}</span>
    </div>
  )
}

/** 缩小的工作台：和真实工作台一样，侧栏色打底，内容是一块圆角卡片。 */
export function WorkbenchPreview({ preferences, mode, loading }: {
  preferences: AppearancePreferences
  mode: AppearanceMode
  loading: boolean
}) {
  const { t } = useLocale()
  const content = { fontFamily: 'var(--content-font-family)', fontSize: 'var(--content-font-size)' }
  return (
    <div
      role="img"
      aria-label={loading ? t('加载预览') : t('主题预览')}
      data-appearance-preview={mode}
      data-appearance-preview-preset={preferences.preset}
      data-appearance-preview-motion={preferences.motion}
      style={appearanceStyle(preferences, mode)}
      className="bg-sidebar text-sidebar-foreground border-sidebar-border relative isolate flex min-h-80 min-w-0 overflow-hidden rounded-2xl border font-sans text-sm shadow-sm select-none"
    >
      {loading && (
        <div className="bg-background absolute inset-0 z-20 grid place-items-center">
          <LaunchIndicator />
        </div>
      )}
      <div className="flex w-[36%] max-w-44 min-w-0 shrink-0 flex-col gap-0.5 p-2 text-[0.92em]">
        <SidebarRow icon={FingerprintIcon} active>{t('配置管理')}</SidebarRow>
        <SidebarRow icon={NetworkIcon}>{t('代理配置')}</SidebarRow>
        <SidebarRow icon={PuzzleIcon}>{t('扩展中心')}</SidebarRow>
        <div className="mt-auto flex min-w-0 items-center gap-2 px-2 pt-2">
          <span className="bg-brand size-5 shrink-0 rounded-full" />
          <span className="bg-sidebar-foreground/20 h-1.5 w-12 rounded-full" />
        </div>
      </div>
      <div className="bg-background text-foreground relative my-1.5 mr-1.5 flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border">
        {!loading && <ThemeBackdrop preset={preferences.preset} mode={mode} scope="preview" />}
        <div className="relative z-10 flex h-10 shrink-0 items-center justify-between gap-1 border-b px-3 font-medium">
          <span className="truncate">{t('配置管理')}</span>
          <span className="bg-primary text-primary-foreground flex items-center gap-1 rounded-md px-2 py-1 text-xs">
            <PlusIcon className="size-3" />{t('新建配置')}
          </span>
        </div>
        <div className="relative z-10 min-h-0 flex-1 space-y-2 px-3 py-3" style={content}>
          {['Chromium', 'Firefox'].map((name) => (
            <div key={name} className="bg-card/95 flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
              <span className="truncate">{name}</span>
              <span className="bg-muted text-muted-foreground rounded-md px-2 py-1 text-xs">{t('启动')}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** 小缩略图：侧栏与配置列表色块。 */
export function ThemeThumb({ preferences, mode, badge, className, style }: {
  preferences: AppearancePreferences
  mode: AppearanceMode
  badge?: string
  className?: string
  style?: CSSProperties
}) {
  return (
    <span
      aria-hidden="true"
      data-appearance-preview={mode}
      data-appearance-preview-preset={preferences.preset}
      data-appearance-preview-motion={preferences.motion}
      style={{ ...appearanceStyle(preferences, mode), ...style }}
      className={cn('bg-sidebar border-sidebar-border relative flex h-16 overflow-hidden rounded-lg border', className)}
    >
      <span className="flex w-[30%] flex-col gap-1 p-1.5">
        <span className="bg-primary size-2 rounded-full" />
        <span className="bg-sidebar-foreground/25 h-1 w-4/5 rounded-full" />
        <span className="bg-sidebar-accent h-1.5 w-full rounded-sm" />
        <span className="bg-sidebar-foreground/25 h-1 w-3/5 rounded-full" />
      </span>
      <span className="bg-background relative my-1 mr-1 flex min-w-0 flex-1 flex-col justify-between overflow-hidden rounded-md border p-1.5">
        <ThemeBackdrop preset={preferences.preset} mode={mode} scope="thumb" />
        <span className="bg-muted relative z-10 ml-auto h-2 w-2/5 rounded-full" />
        <span className="relative z-10 space-y-1">
          <span className="bg-foreground/70 block h-1 w-4/5 rounded-full" />
          <span className="bg-muted-foreground/50 block h-1 w-3/5 rounded-full" />
        </span>
        <span className="bg-card relative z-10 flex h-3 items-center justify-end rounded-full border px-0.5">
          <span className="bg-primary size-2 rounded-full" />
        </span>
      </span>
      {badge ? (
        <span className="bg-primary text-primary-foreground pointer-events-none absolute top-1 right-1 z-20 rounded px-1 py-px text-[9px] leading-tight font-medium shadow-xs">
          {badge}
        </span>
      ) : null}
    </span>
  )
}
