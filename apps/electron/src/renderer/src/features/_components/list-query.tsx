import { useEffect, useRef, type ReactNode } from 'react'
import { ChevronDownIcon, SearchIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@solipaw/ui/components/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@solipaw/ui/components/input-group'
import { Kbd } from '@solipaw/ui/components/kbd'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'

/** 多选下拉里的一项。 */
export type FilterOption<T extends string> = {
  value: T
  label: string
  /** 是否翻译 `label`（标签、分组这类用户自己取的名字不翻译）。 */
  translate?: boolean | undefined
  /** 这一项的数量，没有就不显示。 */
  count?: number | undefined
  /** 圆点颜色：Tailwind 类名，或 `#` 开头的颜色值。 */
  dot?: string | undefined
}

function Dot({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('size-1.5 shrink-0 rounded-full', color.startsWith('#') ? undefined : color)}
      style={color.startsWith('#') ? { backgroundColor: color } : undefined}
    />
  )
}

/**
 * 查询栏里的多选筛选：按钮上是「类别：已选的名字」，没有选时是「全部」。菜单里勾选可以选几个，它们之间是“或”；
 * 不同筛选之间是“且”。勾选时菜单不关闭，方便一次选完。
 */
export function FilterMenu<T extends string>({ label, values, options, onChange }: {
  label: string
  values: readonly T[]
  options: readonly FilterOption<T>[]
  onChange: (values: T[]) => void
}) {
  const { t } = useLocale()
  const text = (option: FilterOption<T>) => (option.translate === false ? option.label : t(option.label))
  const names = options.filter((option) => values.includes(option.value)).map(text)
  const summary = names.length ? names.join('、') : t('全部')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="max-w-48 font-normal" />}>
        <span className="text-muted-foreground shrink-0">{t(label)}：</span>
        <span className="min-w-0 truncate" title={summary}>{summary}</span>
        <ChevronDownIcon className="text-muted-foreground ml-auto opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-40">
        <DropdownMenuCheckboxItem closeOnClick={false} checked={!names.length} onCheckedChange={() => onChange([])}>
          {t('全部')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            key={option.value}
            closeOnClick={false}
            checked={values.includes(option.value)}
            onCheckedChange={(checked) =>
              onChange(checked ? [...values, option.value] : values.filter((value) => value !== option.value))
            }
          >
            {option.dot ? <Dot color={option.dot} /> : null}
            <span className="min-w-0 truncate">{text(option)}</span>
            {option.count !== undefined ? <span className="text-muted-foreground ml-auto pl-3 tabular-nums">{option.count}</span> : null}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * 列表页的查询栏（配置管理、代理配置、扩展中心、我的任务共用）：搜索框（按 `/` 聚焦）、筛选（`FilterMenu`）、
 * 有筛选或搜索词时的重置，右端放页面自己的附加内容（如调度状态）。
 */
export function ListQueryBar({ label, placeholder, query, onQueryChange, hasFilter, onReset, filters, trailing }: {
  /** 查询栏的名字（`role="search"` 与搜索框的标签）。 */
  label: string
  placeholder: string
  query: string
  onQueryChange: (query: string) => void
  hasFilter: boolean
  onReset: () => void
  filters?: ReactNode
  trailing?: ReactNode
}) {
  const { t } = useLocale()
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (target.closest('input,textarea,[contenteditable],[role=dialog],[role=menu]')) return
      if (event.key !== '/') return
      event.preventDefault()
      search.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div role="search" aria-label={t(label)} className="flex shrink-0 flex-wrap items-center gap-2">
      <InputGroup className="min-w-44 flex-[1_1_14rem] sm:max-w-xs">
        <InputGroupAddon>
          <SearchIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          ref={search}
          type="search"
          aria-label={t(label)}
          placeholder={t(placeholder)}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
        {!query ? (
          <InputGroupAddon align="inline-end" className="hidden sm:flex">
            <Kbd>/</Kbd>
          </InputGroupAddon>
        ) : null}
      </InputGroup>
      {filters}
      {hasFilter ? (
        <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={onReset}>
          {t('重置')}
        </Button>
      ) : null}
      {trailing ? <div className="ml-auto flex flex-wrap items-center gap-2">{trailing}</div> : null}
    </div>
  )
}
