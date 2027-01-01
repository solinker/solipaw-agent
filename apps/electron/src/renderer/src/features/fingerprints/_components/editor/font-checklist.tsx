import { useMemo, useState } from 'react'
import { PlusIcon, SearchIcon } from 'lucide-react'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@solipaw/ui/components/tabs'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { Input } from '@solipaw/ui/components/input'
import { useLocale } from '@/i18n/locale-provider'
import { FieldMessage, useEditor } from './fields'

const PATH = 'fonts.families'

/**
 * 字体白名单按勾选编辑：候选是声称系统的模板字体，加上名单里已有的和用户这次加的；
 * 默认全勾，取消勾选就是从白名单里去掉。名单按候选的顺序写回，搜索框里回车勾上同名的字体，没有同名的就加进来。
 */
export function FontChecklist({
  device,
  tiers,
}: {
  device: readonly string[]
  tiers: { label: string; fonts: false | { families?: readonly string[] } | undefined }[]
}) {
  const { t } = useLocale()
  const { draft, set, errors, disabled } = useEditor()
  const families = ((draft.fonts as { families?: string[] } | undefined)?.families ??
    []) as string[]
  const [added, setAdded] = useState<string[]>(families)
  const [tab, setTab] = useState('all')
  const [query, setQuery] = useState('')

  const candidates = useMemo(() => {
    const seen = new Set<string>()
    return [...device, ...families, ...added].filter(
      (family) => !seen.has(family) && seen.add(family)
    )
  }, [device, families, added])
  const selected = useMemo(() => new Set(families), [families])
  const needle = query.trim().toLowerCase()
  const shown = candidates.filter(
    (family) =>
      (tab === 'all' || selected.has(family)) && (!needle || family.toLowerCase().includes(needle))
  )
  const exact = candidates.find((family) => family.toLowerCase() === needle)
  const shownSelected = shown.filter((family) => selected.has(family)).length

  const write = (next: Set<string>) => {
    const list = candidates.filter((family) => next.has(family))
    set(PATH, list.length ? list : undefined)
  }
  const toggle = (family: string, checked: boolean) => {
    const next = new Set(selected)
    if (checked) next.add(family)
    else next.delete(family)
    write(next)
  }
  // 全选只作用于当前搜索结果，方便“搜 Noto，全部去掉”。
  const toggleShown = (checked: boolean) => {
    const next = new Set(selected)
    for (const family of shown) {
      if (checked) next.add(family)
      else next.delete(family)
    }
    write(next)
  }
  // 回车：列表里已有的就勾上，没有的加到最后并勾上。
  const add = () => {
    const family = query.trim()
    if (!family) return
    if (exact) toggle(exact, true)
    else {
      setAdded((current) => [...current, family])
      set(PATH, [...candidates.filter((item) => selected.has(item)), family])
    }
    setQuery('')
  }

  return (
    <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-3">
      {!!tiers.length && (
        <div className="grid grid-cols-3 gap-1.5">
          {tiers.map(({ label, fonts }) => (
            <Button
              type="button"
              key={label}
              size="sm"
              className="h-auto flex-col gap-0.5 px-1 py-1.5 whitespace-normal"
              variant="outline"
              disabled={disabled || !fonts}
              title={label === '随机组合' ? t('相同的设备种子会生成相同的字体组合。') : undefined}
              onClick={() => {
                if (fonts) {
                  set('fonts', fonts)
                  setQuery('')
                }
              }}
            >
              {t(label)}
              {fonts && (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {fonts.families?.length}
                </span>
              )}
            </Button>
          ))}
        </div>
      )}
      <div className="bg-popover sticky top-0 z-10 space-y-2 pb-1">
        <TabsList className="w-full">
          <TabsTrigger value="all">
            {t('全部字体')} · {candidates.length}
          </TabsTrigger>
          <TabsTrigger value="selected">
            {t('已选择')} · {selected.size}
          </TabsTrigger>
        </TabsList>
        <div
          aria-invalid={Boolean(errors[PATH])}
          className="aria-invalid:border-destructive overflow-hidden rounded-lg border"
        >
          <div className="flex items-center gap-2 px-2 py-1.5">
            <Checkbox
              aria-label={t('全选')}
              checked={shown.length > 0 && shownSelected === shown.length}
              indeterminate={shownSelected > 0 && shownSelected < shown.length}
              disabled={disabled || !shown.length}
              onCheckedChange={(checked) => toggleShown(checked)}
            />
            <div className="relative min-w-0 flex-1">
              <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
              <Input
                aria-label={t('搜索或添加字体')}
                placeholder={t('搜索或添加字体')}
                maxLength={512}
                value={query}
                disabled={disabled}
                className="h-7 border-0 pl-7 shadow-none focus-visible:ring-0 dark:bg-transparent"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.key !== 'Enter') return
                  event.preventDefault()
                  add()
                }}
              />
            </div>
            {needle && !exact ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7"
                disabled={disabled}
                onClick={add}
              >
                <PlusIcon />
                {t('添加')}
              </Button>
            ) : null}
          </div>
        </div>
        {selected.size > 1024 && (
          <p className="text-destructive text-xs">{t('最多选择 1024 个字体。')}</p>
        )}
        <FieldMessage paths={[PATH]} />
      </div>
      <TabsContent key={tab} value={tab} className="grid min-w-0 gap-0.5">
        {shown.map((family) => (
          <label
            key={family}
            className="hover:bg-muted/60 flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm has-disabled:cursor-not-allowed"
          >
            <Checkbox
              checked={selected.has(family)}
              disabled={disabled}
              onCheckedChange={(checked) => toggle(family, checked)}
            />
            <span
              className={
                selected.has(family) ? 'wrap-anywhere' : 'text-muted-foreground wrap-anywhere'
              }
            >
              {family}
            </span>
          </label>
        ))}
        {!shown.length && (
          <p className="text-muted-foreground col-span-full px-2 py-3 text-center text-xs">
            {t('没有匹配的字体')}
          </p>
        )}
      </TabsContent>
    </Tabs>
  )
}
