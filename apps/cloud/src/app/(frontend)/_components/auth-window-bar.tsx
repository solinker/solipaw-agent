'use client'

import { solipawWebsite } from '@solipaw/contracts/desktop-release'
import { LanguagesIcon, MoonIcon, SunIcon } from 'lucide-react'
import { cn } from '@solipaw/ui/lib/utils'
import { Button } from '@solipaw/ui/components/button'
import { ToggleGroup, ToggleGroupItem } from '@solipaw/ui/components/toggle-group'
import { SolipawLockup } from '@/components/solipaw-lockup'
import { useAppearance } from '@/components/appearance-provider'
import { useLocale } from '@/i18n/locale-provider'
import type { Locale } from '@/i18n/locale'

const languages: { value: Locale; label: string; name: string }[] = [
  { value: 'zh-CN', label: '中文', name: '中文' },
  { value: 'en-US', label: 'EN', name: 'English' },
]

export function AuthWindowBar({ className }: { className?: string }) {
  const { locale, setLocalePreference, t } = useLocale()
  const appearance = useAppearance()
  const isDark = appearance.resolvedMode === 'dark'
  return (
    <header className={cn('bg-background flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-3 px-4 py-2 md:px-8', className)}>
      <a href={solipawWebsite} aria-label={`巧狸 · ${t('返回首页')}`} className="rounded-lg transition-opacity hover:opacity-80">
        <SolipawLockup compact />
      </a>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t(isDark ? '切换浅色模式' : '切换深色模式')}
          title={t(isDark ? '切换浅色模式' : '切换深色模式')}
          onClick={() => appearance.setMode(isDark ? 'light' : 'dark')}
          className="border-border/70 bg-muted/80 text-muted-foreground hover:bg-muted hover:text-foreground size-9 rounded-full border"
        >
          {isDark ? <SunIcon aria-hidden="true" className="size-4" /> : <MoonIcon aria-hidden="true" className="size-4" />}
        </Button>
        <ToggleGroup
          id="auth-language"
          aria-label={t('界面语言')}
          spacing={0.5}
          value={[locale]}
          onValueChange={(value) => {
            // Pressing the active language again must not leave the group empty.
            const next = value[0]
            if (next === 'zh-CN' || next === 'en-US') setLocalePreference(next)
          }}
          className="border-border/70 bg-muted/80 h-9 rounded-full border p-0.5"
        >
          <LanguagesIcon aria-hidden="true" className="text-muted-foreground mr-0.5 ml-2 size-3.5" />
          {languages.map((language) => (
            <ToggleGroupItem
              key={language.value}
              value={language.value}
              aria-label={language.name}
              lang={language.value}
              className="text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 min-w-10 rounded-full px-2.5 text-xs font-medium hover:bg-transparent aria-pressed:ring-border/70 aria-pressed:shadow-sm aria-pressed:ring-1 dark:aria-pressed:bg-input-hover"
            >
              {language.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </header>
  )
}
