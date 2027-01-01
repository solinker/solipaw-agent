import { useEffect, useState } from 'react'
import { Database, ShieldCheck, X } from 'lucide-react'
import type { DataAccess, PluginEntry } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { Spinner } from '@solipaw/ui/components/spinner'
import { useLocale } from '@/i18n/locale-provider'
import { usePluginText } from '@/plugins/text'
import { useCoreQuery } from '@/providers/desktop-provider'

interface PickerProps {
  scope: string
  id?: string
  disabled: boolean
  endpoint: string
  plugins: readonly PluginEntry[]
  producer?: { pluginId: string; title: string; description: string }
  permissions: string[]
  revision: number
  access?: DataAccess
  onChange(access?: DataAccess, expiresAt?: number): void
}

export function DataPicker(props: PickerProps) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const count = props.access ? props.access.datasetIds.length + Number(!!props.access.currentPluginId) : 0
  return <div className="flex items-center gap-0.5">
    <Button type="button" size="sm" variant={count ? 'secondary' : 'ghost'} className="h-7 px-2 text-xs"
      data-testid="data-tools-picker" onClick={() => setOpen(true)} disabled={props.disabled}
      aria-haspopup="dialog" aria-expanded={open} title={t('选择本轮数据')}>
      <Database className="size-3.5" />{count ? t('数据 · {count}', { count }) : t('数据')}
    </Button>
    {!!count && <Button type="button" size="icon-xs" variant="ghost" data-testid="data-tools-clear"
      disabled={props.disabled} aria-label={t('清除本轮数据授权')} title={t('清除本轮数据授权')} onClick={() => props.onChange()}>
      <X />
    </Button>}
    {open && !props.disabled && <Dialog open onOpenChange={setOpen}>
      <Options {...props} close={() => setOpen(false)} />
    </Dialog>}
  </div>
}

// Keep the pending selection inside the open dialog. No raw rows are requested by the composer.
function Options({ scope, id, endpoint, plugins, producer, permissions, revision, access, onChange, close }: PickerProps & { close(): void }) {
  const { t, locale } = useLocale()
  const pluginText = usePluginText()
  const names = new Map(plugins.map(({ manifest }) => [manifest.id, pluginText(manifest.name)]))
  const [checked, setChecked] = useState(access?.datasetIds ?? [])
  const [currentPluginId, setCurrentPluginId] = useState(access?.currentPluginId)
  const query = useCoreQuery(client => id ? client.chat.dataSources({ scope, id }) : Promise.resolve([]), [scope, id])
  const [now, setNow] = useState(Date.now)
  const sources = (query.data ?? []).filter(source => source.expiresAt > now)
  const earliest = Math.min(...sources.map(source => source.expiresAt))
  useEffect(() => {
    if (!Number.isFinite(earliest)) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(1, earliest - Date.now()))
    return () => window.clearTimeout(timer)
  }, [earliest, now])
  const selected = sources.filter(source => checked.includes(source.datasetId))
  const datasetIds = selected.map(source => source.datasetId)
  const count = datasetIds.length + Number(!!currentPluginId)
  const atLimit = count >= 8
  const expired = query.status === 'ready' && checked.length !== selected.length
  function apply() {
    if (selected.some(source => source.expiresAt <= Date.now())) {
      setNow(Date.now())
      return
    }
    if (count > 8 || expired || (currentPluginId && producer?.pluginId !== currentPluginId)) return
    onChange(count ? { datasetIds, revision, ...(currentPluginId && { currentPluginId }) } : undefined,
      selected.length ? Math.min(...selected.map(source => source.expiresAt)) : undefined)
    close()
  }
  return <DialogContent data-testid="data-tools-dialog" className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
    <DialogHeader className="pr-8">
      <DialogTitle>{t('选择本轮数据')}</DialogTitle>
      <DialogDescription>{t('仅授权下一条消息使用所选表格。发送后或切换模型时清除授权。')}</DialogDescription>
    </DialogHeader>
    <div className="space-y-2">
      {producer && <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
        <Checkbox data-testid="data-tools-current" className="mt-0.5" checked={currentPluginId === producer.pluginId}
          disabled={atLimit && !currentPluginId} onCheckedChange={value => setCurrentPluginId(value ? producer.pluginId : undefined)} />
        <span>
          <span className="font-medium">{producer.title} · {names.get(producer.pluginId) ?? producer.pluginId}</span>
          <span className="text-muted-foreground block text-xs">{producer.description}</span>
        </span>
      </label>}
      {query.status === 'loading' && <Spinner aria-label={t('加载中')} />}
      {query.status === 'error' && <p role="alert">{t('无法获取可用表格，请重新打开选择器。')}</p>}
      {query.status === 'ready' && !sources.length && <p className="text-muted-foreground text-xs">{t('当前对话暂无可用表格。')}</p>}
      {sources.map(source => <label key={source.datasetId} className="flex cursor-pointer items-center gap-3 rounded-lg border p-3">
        <Checkbox data-testid={'data-tools-source-' + source.ordinal} checked={checked.includes(source.datasetId)}
          disabled={atLimit && !checked.includes(source.datasetId)}
          onCheckedChange={value => setChecked(previous => value ? [...previous, source.datasetId] : previous.filter(item => item !== source.datasetId))} />
        <span className="min-w-0 flex-1">
          {t('第 {n} 份 · {rows} 行 × {columns} 列', { n: source.ordinal, rows: source.rows, columns: source.columns })}
          {source.partial && <span className="text-muted-foreground"> · {t('部分数据')}</span>}
          <span className="text-muted-foreground block text-xs wrap-anywhere">{names.get(source.pluginId) ?? source.pluginId}</span>
        </span>
        <span className="text-muted-foreground text-xs tabular-nums">{new Date(source.updatedAt).toLocaleTimeString(locale)}</span>
      </label>)}
      {atLimit && <p role="status" className="text-muted-foreground text-xs">{t('每轮最多 8 份表格，包含本轮新增的表格。')}</p>}
      {expired && <div className="flex items-center justify-between gap-2 text-xs">
        <p role="alert">{t('部分已选表格已过期或被清除。')}</p>
        <Button size="xs" variant="outline" type="button" onClick={() => setChecked(datasetIds)}>{t('移除失效项')}</Button>
      </div>}
    </div>
    <div className="bg-muted space-y-1.5 rounded-lg p-3 text-xs leading-5">
      <p className="flex items-start gap-1.5"><ShieldCheck className="mt-0.5 size-4 shrink-0" />
        <bdi className="min-w-0 font-medium wrap-anywhere" dir="ltr">{endpoint}</bdi>
      </p>
      <p>{t(permissions.includes('analyze')
        ? '此模型服务可收到列名、行列数，以及每次汇总的统计值和最多 10 个分组名称。统计值和分组名称可能包含单元格原文。明细在本机处理，模型回复会保存在对话历史中。'
        : '此模型服务可收到表格数量、行列数和列名。明细在本机处理，模型回复会保存在对话历史中。')}</p>
      {(!permissions.includes('analyze') || !permissions.includes('export')) &&
        <p>{t('要让助手分析表格或准备 Excel，请在「Agent 插件」中授予相应权限。')}</p>}
      {permissions.includes('export') && <p>{t('助手只准备 Excel，须由你点击导出保存文件。')}</p>}
    </div>
    <DialogFooter>
      <Button type="button" variant="outline" onClick={close}>{t('取消')}</Button>
      <Button type="button" data-testid="data-tools-apply" disabled={query.status !== 'ready' || expired || (!count && !access)}
        onClick={apply}>{t('确认选择')}</Button>
    </DialogFooter>
  </DialogContent>
}
