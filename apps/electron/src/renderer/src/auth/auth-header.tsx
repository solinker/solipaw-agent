import { LanguagesIcon, MoonIcon, SunIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { ToggleGroup, ToggleGroupItem } from '@solipaw/ui/components/toggle-group'
import { SolipawLogo } from '@solipaw/ui/components/solipaw-logo'
import { cn } from '@solipaw/ui/lib/utils'
import { useAppearance } from '@/components/appearance-provider'
import { useLocale } from '@/i18n/locale-provider'
import { useDesktop } from '@/providers/desktop-provider'

export function AuthHeader() {
  const { locale, setLocalePreference, t } = useLocale()
  const { platform, shell } = useDesktop()
  const appearance = useAppearance()
  const mac = platform === 'darwin' && !shell.fullscreen
  const dark = appearance.resolvedMode === 'dark'

  return (
    <header data-platform={platform} className={cn(
      'desktop-drag-region flex shrink-0 items-center justify-between gap-4',
      mac ? 'h-13 pt-2 pl-[94px]' : 'h-12 pl-5 md:pl-8',
      platform !== 'darwin' ? 'pr-[146px]' : 'pr-4 md:pr-8'
    )}>
      <span className="inline-flex items-center gap-1">
        <SolipawLogo variant="compact" className="size-6" />
        <img src="/brand/solipaw/wordmark.svg" width={66} height={14} alt="SoliPaw" draggable={false} />
      </span>
      <div className="desktop-no-drag flex shrink-0 items-center gap-2">
        <Button variant="ghost" size="icon-sm"
          aria-label={t(dark ? '切换浅色模式' : '切换深色模式')}
          title={t(dark ? '切换浅色模式' : '切换深色模式')}
          onClick={() => appearance.update({ mode: dark ? 'light' : 'dark' })}
          className="border-border/70 bg-muted/80 text-muted-foreground hover:bg-muted hover:text-foreground size-9 rounded-full border">
          {dark ? <SunIcon className="size-4" /> : <MoonIcon className="size-4" />}
        </Button>
        <ToggleGroup id="auth-language" aria-label={t('界面语言')} spacing={0.5} value={[locale]}
          onValueChange={([next]) => { if (next === 'zh-CN' || next === 'en-US') setLocalePreference(next) }}
          className="border-border/70 bg-muted/80 h-9 rounded-full border p-0.5">
          <LanguagesIcon aria-hidden="true" className="text-muted-foreground mr-0.5 ml-2 size-3.5" />
          {(['zh-CN', 'en-US'] as const).map(value => (
            <ToggleGroupItem key={value} value={value} lang={value} aria-label={value === 'zh-CN' ? '中文' : 'English'}
              className="text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 min-w-10 rounded-full px-2.5 text-xs font-medium hover:bg-transparent aria-pressed:ring-border/70 aria-pressed:shadow-sm aria-pressed:ring-1">
              {value === 'zh-CN' ? '中文' : 'EN'}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </header>
  )
}
