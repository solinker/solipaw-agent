import { useState } from 'react'
import { Check, ChevronRight, Search, SearchX } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { useLocale } from '@/i18n/locale-provider'
import { filterPresets, providerCategories, type ProviderCategory, type ProviderPreset } from '../lib/provider-presets'
import { ProviderLogo } from './provider-logo'

export function ProviderDirectory({ presets, configured, disabled, onAdd }: {
  presets: ProviderPreset[]
  configured: Set<string>
  disabled: boolean
  onAdd: (preset: ProviderPreset) => void
}) {
  const { t, locale } = useLocale()
  const [category, setCategory] = useState<ProviderCategory>('全部')
  const [search, setSearch] = useState('')
  const results = filterPresets(presets, category, search)
  const groups = category === '全部' && !search.trim() ? [
    { title: '常用服务商', items: results.filter(preset => preset.popular) },
    { title: '更多服务商', items: results.filter(preset => !preset.popular) },
  ] : [{ title: search.trim() ? '搜索结果' : category, items: results }]

  return (
    <section className="@container space-y-5" aria-label={t('添加服务商')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label={t('服务商分类')} className="bg-muted inline-flex flex-wrap gap-0.5 rounded-lg p-0.5">
          {providerCategories.map(item => (
            <Button key={item} size="sm" variant="ghost" aria-pressed={category === item}
              className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
              onClick={() => setCategory(item)}>
              {t(item)}
            </Button>
          ))}
        </div>
        <div className="relative w-full @xl:w-64">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" aria-hidden />
          <Input type="search" className="pl-8" aria-label={t('搜索服务商或模型')} placeholder={t('搜索服务商或模型')}
            value={search} onChange={event => setSearch(event.target.value)} />
        </div>
      </div>
      {groups.map(({ title, items }) => items.length > 0 && (
        <section key={title} className="space-y-2.5">
          <h2 className="text-sm font-semibold">{t(title)}</h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3">
            {items.map(preset => {
              const saved = configured.has(preset.baseURL)
              const name = locale === 'en-US' && preset.nameEn || preset.name
              const description = locale === 'en-US' && preset.descriptionEn || preset.description
              return (
                <Button key={preset.id} data-testid={'preset-' + preset.id} disabled={disabled}
                  variant="ghost" onClick={() => onAdd(preset)}
                  aria-label={t(saved ? '再添加一个 {name}' : '添加 {name}', { name })}
                  className="group bg-card border-border hover:border-foreground/25 hover:bg-muted/60 h-auto min-w-0 justify-start gap-3.5 rounded-xl px-4 py-4 text-left">
                  <ProviderLogo preset={preset} />
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-semibold">{name}</span>
                      {saved && <Check aria-hidden className="text-success size-3.5" />}
                    </span>
                    <span className="text-muted-foreground block truncate text-xs font-normal">{description || new URL(preset.baseURL).host}</span>
                  </span>
                  <ChevronRight aria-hidden className="text-muted-foreground/60 group-hover:text-foreground size-4 transition-colors" />
                </Button>
              )
            })}
          </div>
        </section>
      ))}
      {!results.length && (
        <div className="text-muted-foreground flex flex-col items-center gap-3 py-12 text-sm" role="status">
          <SearchX aria-hidden className="size-6" />
          {t(presets.length ? '没有匹配的服务商' : '当前没有预设，可添加自定义服务商。')}
          {presets.length > 0 && <Button variant="outline" size="sm" onClick={() => { setCategory('全部'); setSearch('') }}>{t('清除筛选')}</Button>}
        </div>
      )}
    </section>
  )
}
