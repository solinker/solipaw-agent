import { useEffect, useState, type ReactNode } from 'react'
import { CheckCircle2Icon, TriangleAlertIcon } from 'lucide-react'
import { proxyPoolGroupSchema, proxyPoolTypeLabels, type NativeProxyType, type ProxyPoolEntry } from '@solipaw/contracts'
import type { ProxyImportParseResult } from '@solipaw/api/desktop'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { FieldError } from '@solipaw/ui/components/field'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@solipaw/ui/components/select'
import { Spinner } from '@solipaw/ui/components/spinner'
import { ToggleGroup, ToggleGroupItem } from '@solipaw/ui/components/toggle-group'
import { cn } from '@solipaw/ui/lib/utils'
import { sheetRowGrid } from '@/components/sheet-section'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from '@/providers/desktop-provider'
import { splitServer } from '../_lib/proxy-pool-view'

export type ProxyFormState = { dirty: boolean; saving: boolean }

/** 只有当前页签挂载。抽屉根据它的状态确认放弃，在保存期间禁用切换和二级入口。 */
export function useReportFormState(dirty: boolean, saving: boolean, report: (state: ProxyFormState) => void) {
  useEffect(() => {
    report({ dirty, saving })
  }, [dirty, saving, report])
}

/** 分区里的一行：标签在左、控件在右（窄屏在上），和配置编辑器、任务抽屉同一排法；`title` 只在悬停时显示。 */
export function Row({ label, htmlFor, title, stacked, children }: {
  label: string; htmlFor?: string; title?: string; stacked?: boolean; children: ReactNode
}) {
  const { t } = useLocale()
  return (
    <div className={stacked ? 'grid gap-1.5' : sheetRowGrid} title={title ? t(title) : undefined}>
      <Label htmlFor={htmlFor} className={cn('self-start', !stacked && 'sm:min-h-8')}>{t(label)}</Label>
      <div className="min-w-0 space-y-2">{children}</div>
    </div>
  )
}

/** 分段按钮，外观与任务、配置里的单选一致。 */
export function Segmented<T extends string>({ label, value, options, onChange, disabled }: {
  label: string; value: T; options: readonly { value: T; label: string; count?: number }[]; onChange(value: T): void; disabled?: boolean
}) {
  const { t } = useLocale()
  return (
    <ToggleGroup
      aria-label={t(label)}
      size="sm"
      spacing={1}
      value={[value]}
      disabled={disabled ?? false}
      className="bg-muted-hover w-fit max-w-full flex-wrap p-0.5"
      onValueChange={(next) => {
        if (next[0]) onChange(next[0] as T)
      }}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground gap-1.5 px-3 font-normal aria-pressed:shadow-sm"
        >
          <span>{t(option.label)}</span>
          {option.count !== undefined && (
            <span className="bg-muted text-muted-foreground rounded-full px-1.5 py-px text-[0.6875rem] leading-tight tabular-nums">
              {option.count}
            </span>
          )}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

/** 分组输入，下面是已有分组的胶囊，点一下选中、再点取消；留空为未分组。 */
export function GroupInput({ id, value, groups, onChange, disabled, required = false }: {
  id: string; value: string; groups: readonly string[]; onChange(value: string): void; disabled?: boolean; required?: boolean
}) {
  const { t } = useLocale()
  return (
    <div className="grid gap-2">
      <Input id={id} list={`${id}-groups`} value={value} maxLength={30} autoComplete="off" disabled={disabled}
        required={required} placeholder={t(required ? '请填写分组名' : '留空为未分组')} onChange={(event) => onChange(event.target.value)} />
      <datalist id={`${id}-groups`}>{groups.map((group) => <option key={group} value={group} />)}</datalist>
      {groups.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {groups.slice(0, 8).map((group) => (
            <Button
              key={group}
              type="button"
              size="xs"
              variant="outline"
              aria-pressed={group === value}
              disabled={disabled ?? false}
              onClick={() => onChange(group === value ? '' : group)}
              className={cn('font-normal', group === value ? 'border-primary/45 bg-primary/10 text-foreground' : 'text-muted-foreground')}
            >
              {group}
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}
export const groupValue = (text: string) => (text.trim() ? proxyPoolGroupSchema.parse(text) : null)

const NONE = 'none'
/**
 * 选池里的一个代理（前置代理、拉取订阅经过的代理）：按分组列出，第一项是“不使用”。`entries` 已排除不能选的。
 */
export function PoolProxySelect({ id, value, entries, noneLabel, onChange, disabled }: {
  id?: string; value: string | null; entries: readonly ProxyPoolEntry[]; noneLabel: string; onChange(value: string | null): void; disabled?: boolean
}) {
  const { t } = useLocale()
  const groups = new Map<string, ProxyPoolEntry[]>()
  for (const entry of entries) groups.set(entry.group ?? '', [...(groups.get(entry.group ?? '') ?? []), entry])
  const selected = value ? entries.find((entry) => entry.id === value) : undefined
  return (
    <Select value={value ?? NONE} disabled={disabled ?? false} onValueChange={(next) => onChange(!next || next === NONE ? null : String(next))}>
      <SelectTrigger id={id} className="w-full min-w-0">
        <SelectValue>{value ? (selected?.name ?? t('代理已不在代理配置里')) : t(noneLabel)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{t(noneLabel)}</SelectItem>
        {[...groups.entries()].map(([group, items]) => (
          <SelectGroup key={group || '\u0000'}>
            <SelectLabel>{group || t('未分组')}</SelectLabel>
            {items.map((entry) => (
              <SelectItem key={entry.id} value={entry.id}>
                <span className="min-w-0 truncate">{entry.name}</span>
                <span className="text-muted-foreground ml-2 font-mono text-xs">{splitServer(entry.server).scheme}</span>
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}

export type CheckLine = {
  ok?: boolean; latencyMs?: number; error?: string
  exit?: { ip: string; country: string }; quality?: { fraudScore: number; residential: boolean }
}
/** 检测结果的一行：可用（延迟、出口、IP 质量）、不可用（原因）、未检测，或表单问题 `notice`。 */
export function CheckSummary({ line, notice }: { line: CheckLine | null; notice: string }) {
  const { t } = useLocale()
  if (notice) {
    return (
      <div className="bg-destructive/10 text-destructive flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs">
        <TriangleAlertIcon className="size-3.5 shrink-0" />
        <span>{t(notice)}</span>
      </div>
    )
  }
  const shown: CheckLine = line ?? {}
  return (
    <div
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg px-2.5 py-1.5 text-xs',
        shown.ok === true && 'bg-success/10 text-success',
        shown.ok === false && 'bg-destructive/10 text-destructive',
        shown.ok === undefined && 'bg-muted/50 text-muted-foreground'
      )}
    >
      {shown.ok === true && (
        <span className="inline-flex items-center gap-1 font-medium tabular-nums">
          <CheckCircle2Icon className="size-3.5 shrink-0" />
          {t('可用')} · {t('{ms} 毫秒', { ms: shown.latencyMs ?? 0 })}
        </span>
      )}
      {shown.ok === false && (
        <span className="inline-flex min-w-0 items-center gap-1" title={shown.error}>
          <TriangleAlertIcon className="size-3.5 shrink-0" />
          <span className="truncate">{t('不可用')}{shown.error && `：${t(shown.error)}`}</span>
        </span>
      )}
      {shown.ok === undefined && <span>{t('未检测')}</span>}
      {shown.exit && <span className="tabular-nums opacity-90">{t('出口 {ip} · {country}', { ip: shown.exit.ip, country: shown.exit.country })}</span>}
      {shown.quality && (
        <span className="opacity-90">{t('欺诈分 {score}', { score: shown.quality.fraudScore })} · {t(shown.quality.residential ? '住宅' : '机房')}</span>
      )}
    </div>
  )
}

export const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : '服务器暂时不可用')

/** 端口留空时按协议用的默认端口。 */
export const defaultProxyPorts: Record<NativeProxyType, string> = { http: '80', https: '443', socks4: '1080', socks5: '1080' }

export const typeLabel = (type: unknown) => proxyPoolTypeLabels[type as keyof typeof proxyPoolTypeLabels] ?? String(type)

/**
 * 交给 core 解析的文本（分享链接、Clash 配置、Base64 订阅、原生代理），停止输入 300 毫秒后解析。空文本为 null。
 */
export function useImportParse(text: string, scheme: NativeProxyType) {
  const { client } = useCore()
  const [result, setResult] = useState<{ key: string; parsed: ProxyImportParseResult | null; error: string } | null>(null)
  const key = `${scheme}\n${text}`
  useEffect(() => {
    if (!client || !text.trim()) return
    let current = true
    const timer = setTimeout(() => {
      client.browsers.parsePoolImport({ text, scheme })
        .then((parsed) => current && setResult({ key, parsed, error: '' }))
        .catch((cause: unknown) => current && setResult({ key, parsed: null, error: errorText(cause) }))
    }, 300)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [client, text, scheme, key])
  if (!text.trim()) return { parsed: null, error: '', pending: false }
  if (result?.key !== key) return { parsed: null, error: '', pending: true }
  return { parsed: result.parsed, error: result.error, pending: false }
}

/** 识别结果的徽标：几个、什么类型，几行重复、几行认不出来（列出前三行）。 */
export function ParseSummary({ parsed, error, pending }: { parsed: ProxyImportParseResult | null; error: string; pending: boolean }) {
  const { t } = useLocale()
  if (pending) return <p className="text-muted-foreground flex items-center gap-1.5 text-xs"><Spinner className="size-3" />{t('识别中…')}</p>
  if (error) return <FieldError className="text-xs">{t(error)}</FieldError>
  if (!parsed) return null
  const counts = new Map<string, number>()
  for (const item of parsed.items) {
    const type = item.connection.kind === 'native' ? splitServer(item.connection.server).scheme : typeLabel(item.connection.node.type)
    counts.set(type, (counts.get(type) ?? 0) + 1)
  }
  return (
    <div className="bg-muted/50 space-y-1.5 rounded-lg px-2.5 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline" className="border-success/30 bg-success/10 text-success font-normal">
          {t('认出 {count} 个', { count: parsed.items.length })}
        </Badge>
        {[...counts.entries()].map(([type, count]) => (
          <Badge key={type} variant="secondary" className="font-normal">{`${type} ${count}`}</Badge>
        ))}
        {parsed.duplicates > 0 && (
          <Badge variant="secondary" className="font-normal">{t('{count} 行重复', { count: parsed.duplicates })}</Badge>
        )}
        {parsed.invalid.length > 0 && (
          <Badge variant="outline" className="border-destructive/30 bg-destructive/10 text-destructive font-normal">
            {t('{count} 行无法识别', { count: parsed.invalid.length })}
          </Badge>
        )}
      </div>
      {parsed.invalid.slice(0, 3).map((line) => (
        <p key={`${line.line}:${line.text}`} className="text-destructive truncate" title={line.text}>
          {line.line ? t('第 {line} 行：{message}', { line: line.line, message: t(line.message) }) : t(line.message)}
        </p>
      ))}
    </div>
  )
}
