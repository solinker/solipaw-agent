import { useMemo, useState, type ReactNode } from 'react'
import { SearchIcon } from 'lucide-react'
import { connectionServer, defaultPoolProxyName, type ProxyConnection } from '@solipaw/contracts'
import { Badge } from '@solipaw/ui/components/badge'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { Input } from '@solipaw/ui/components/input'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@solipaw/ui/components/select'
import { toast } from '@solipaw/ui/components/toast'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'
import { splitServer } from '../_lib/proxy-pool-view'
import { typeLabel } from './proxy-form-parts'

/** 订阅自动更新的间隔（分钟）。 */
export const sourceIntervals = [
  { value: 60, label: '每小时' },
  { value: 360, label: '每 6 小时' },
  { value: 720, label: '每 12 小时' },
  { value: 1440, label: '每天' },
] as const

/** 节点多于这些时列表定高、出滚动条，并给筛选框。 */
const LIST_LIMIT = 8

export function intervalLabel(t: ReturnType<typeof useLocale>['t'], value: number) {
  const known = sourceIntervals.find((item) => item.value === value)
  return known ? t(known.label) : t('每 {count} 分钟', { count: value })
}

/** 订阅自动更新的间隔（导入设置和已保存订阅共用）。 */
export function IntervalSelect({ value, onChange, disabled }: { value: number; onChange(value: number): void; disabled?: boolean }) {
  const { t } = useLocale()
  return (
    <Select value={String(value)} disabled={disabled ?? false} onValueChange={(next) => next && onChange(Number(next))}>
      <SelectTrigger className="w-36" aria-label={t('更新间隔')}>
        <SelectValue>{intervalLabel(t, value)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {sourceIntervals.map((item) => <SelectItem key={item.value} value={String(item.value)}>{t(item.label)}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

/** 一次后台更新的结果提示。 */
export function sourceSyncToast(t: ReturnType<typeof useLocale>['t'], name: string, result: { updated?: number; missing?: number }) {
  const parts = [
    result.updated ? t('{count} 个内容有变', { count: result.updated }) : '',
    result.missing ? t('{count} 个已从订阅移除', { count: result.missing }) : '',
  ].filter(Boolean)
  toast.add({ type: 'success', title: t('已更新订阅“{name}”', { name }), description: parts.join('，') || t('没有变化') })
}

export type NodeBadge = { label: string; tone?: 'muted' | 'info' | 'warning' | 'destructive' }
export type NodePickerRow = {
  key: string
  name: string
  type: string
  address: string
  badge?: NodeBadge
  secondaryBadge?: NodeBadge
  /** 禁用该行复选框（如使用中无法取消、或已通过其他方式导入）。 */
  disabled?: boolean
  /** 悬停提示（如本地重命名、无法取消的原因）。 */
  hint?: string
}

const badgeClass = (tone: NodeBadge['tone']) => cn(
  'shrink-0 font-normal',
  tone === 'muted' && 'text-muted-foreground',
  tone === 'info' && 'border-primary/35 bg-primary/10 text-primary',
  tone === 'warning' && 'border-warning/35 bg-warning/10 text-warning',
  tone === 'destructive' && 'border-destructive/35 bg-destructive/10 text-destructive',
)

/** 从连接生成列表显示所需的类型、地址和默认名称。 */
export function connectionRowMeta(item: { name?: string | undefined; connection: ProxyConnection }) {
  const server = connectionServer(item.connection)
  const { scheme, address } = splitServer(server)
  const type = item.connection.kind === 'native' ? scheme : typeLabel(item.connection.node.type)
  return { name: item.name ?? defaultPoolProxyName(server), type, address }
}

/**
 * 勾选节点列表（新建导入和已保存订阅重新拉取共用）：可按名称、地址、协议筛选，表头全选仅切换筛出来的可操作行；
 * 节点多于 8 个时定高并带滚动条。
 */
export function NodePicker({ rows, chosen, disabled, summary, onChange }: {
  rows: readonly NodePickerRow[]
  chosen: ReadonlySet<string>
  disabled: boolean
  summary?: ReactNode
  onChange(next: Set<string>): void
}) {
  const { t } = useLocale()
  const [query, setQuery] = useState('')
  const words = query.trim().toLowerCase()
  const visible = useMemo(
    () => (words ? rows.filter((row) => `${row.name}\n${row.address}\n${row.type}`.toLowerCase().includes(words)) : rows),
    [rows, words],
  )
  const toggleable = visible.filter((row) => !row.disabled)
  const all = toggleable.length > 0 && toggleable.every((row) => chosen.has(row.key))
  const some = toggleable.some((row) => chosen.has(row.key))
  const chosenCount = rows.reduce((count, row) => count + (chosen.has(row.key) ? 1 : 0), 0)

  const select = (keys: readonly string[], on: boolean) => {
    const next = new Set(chosen)
    for (const key of keys) {
      if (on) next.add(key)
      else next.delete(key)
    }
    onChange(next)
  }

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="bg-muted/40 flex min-h-10 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b px-3 py-1.5">
        <Checkbox
          aria-label={t('全选')}
          checked={all}
          indeterminate={some && !all}
          disabled={disabled || !toggleable.length}
          onCheckedChange={(on) => select(toggleable.map((row) => row.key), Boolean(on))}
        />
        <span className="text-sm tabular-nums">
          {t('已选 {count} / {total}', { count: chosenCount, total: rows.length })}
        </span>
        {summary}
        {rows.length > LIST_LIMIT && (
          <div className="relative ml-auto w-48 max-w-full sm:w-52">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
            <Input
              aria-label={t('筛选节点')}
              value={query}
              placeholder={t('筛选名称或地址')}
              className="h-7 pl-7 text-xs"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        )}
      </div>
      <ScrollArea className={cn(rows.length > LIST_LIMIT && 'h-72')}>
        <div className="divide-y">
          {visible.map((row) => {
            const rowDisabled = disabled || Boolean(row.disabled)
            return (
              <label
                key={row.key}
                title={row.hint}
                className={cn(
                  'flex items-center gap-2.5 px-3 py-2 text-sm',
                  rowDisabled ? 'cursor-default opacity-75' : 'hover:bg-muted/50 cursor-pointer',
                )}
              >
                <Checkbox
                  checked={chosen.has(row.key)}
                  disabled={rowDisabled}
                  onCheckedChange={(on) => select([row.key], Boolean(on))}
                />
                <span className="min-w-0 flex-1 truncate" title={row.hint ? `${row.name} — ${row.hint}` : row.name}>
                  {row.name}
                </span>
                {row.badge && <Badge variant="outline" className={badgeClass(row.badge.tone)}>{t(row.badge.label)}</Badge>}
                {row.secondaryBadge && (
                  <Badge variant="outline" className={badgeClass(row.secondaryBadge.tone)}>{t(row.secondaryBadge.label)}</Badge>
                )}
                <Badge variant="outline" className="shrink-0 font-mono text-[0.6875rem]">{row.type}</Badge>
                <span className="text-muted-foreground hidden w-44 shrink-0 truncate text-right font-mono text-xs sm:inline" title={row.address}>
                  {row.address}
                </span>
              </label>
            )
          })}
          {!visible.length && <p className="text-muted-foreground px-3 py-6 text-center text-sm">{t('没有匹配的节点')}</p>}
        </div>
      </ScrollArea>
    </div>
  )
}
