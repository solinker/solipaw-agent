import { useEffect, useRef, useState } from 'react'
import { ChartColumn, FileSpreadsheet, Trash2 } from 'lucide-react'
import type { DataResult, DataView } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { Spinner } from '@solipaw/ui/components/spinner'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from '@/providers/desktop-provider'
import { ResultGrid } from './result-grid'
import { tableWorkbook } from './table-export'
import { downloadWorkbook } from './table-export-button'
import type { Target } from './table-source'

type Props = { target: Target; result: DataResult }
const unavailable = '数据结果已失效，请重新选择表格并分析。'

function title(result: DataResult) {
  return result.kind === 'summary' ? '数据汇总' : '分析结果'
}

export function DataResultCard({ target, result }: Props) {
  const { t } = useLocale()
  const { generation } = useCore()
  const [open, setOpen] = useState(false)
  const [removed, setRemoved] = useState(false)
  return (
    <section data-testid="data-result" className="bg-card flex flex-wrap items-center gap-3 rounded-xl border p-3 text-sm">
      <ChartColumn className="text-primary size-5 shrink-0" />
      <div className="min-w-44 flex-1 space-y-1">
        <p className="font-medium">{t(title(result))} · {t('{rows} 行 × {columns} 列', { rows: result.rows, columns: result.columns })}</p>
        {result.partial && <p className="text-muted-foreground text-xs">{t('来源表格不完整，结果只涵盖已采集的数据。')}</p>}
        {removed ? <p role="status" className="text-muted-foreground text-xs">{t('已清除分析结果。')}</p>
          : result.exportReady && <p className="text-muted-foreground text-xs">{t('已准备好导出，请预览后手动保存。')}</p>}
      </div>
      {!removed && <Button size="sm" variant="outline" data-testid="data-preview" onClick={() => setOpen(true)}>
        {t(result.exportReady ? '预览与导出' : '预览结果')}
      </Button>}
      {open && <Dialog open onOpenChange={setOpen}>
        <DataPreview key={[generation, target.scope, target.id, target.replyId].join('/')}
          target={target} result={result} onRemove={() => { setOpen(false); setRemoved(true) }} />
      </Dialog>}
    </section>
  )
}

function DataPreview({ target, result, onRemove }: Props & { onRemove(): void }) {
  const { t } = useLocale()
  const { client } = useCore()
  const { scope, id, replyId } = target
  const [data, setData] = useState<DataView>()
  const [error, setError] = useState('')
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const mounted = useRef(false)

  function expire() {
    setData(undefined)
    setError(unavailable)
  }

  useEffect(() => {
    mounted.current = true
    let active = true
    let timer: number | undefined
    client.chat.dataView({ scope, id, replyId }).then(view => {
      if (!active) return
      if (!view || view.expiresAt <= Date.now()) return expire()
      setData(view)
      timer = window.setTimeout(expire, view.expiresAt - Date.now())
    }, () => { if (active) expire() })
    return () => { active = mounted.current = false; window.clearTimeout(timer) }
  }, [client, scope, id, replyId])

  // Translate only fixed metric prefixes. The grouping key and all cell text are user data.
  const headers = result.kind !== 'summary' ? data?.headers : data?.headers.map((header, index) => {
    if (index === 0) return header
    if (index === 1 && header === '行数') return t('行数')
    const metric = header.match(/^(非空|不同值|数值个数|合计|平均值|最小值|最大值)( · .*)$/u)
    return metric ? t(metric[1]) + metric[2] : header
  })
  async function download() {
    if (!result.exportReady || !data?.rows.length || !headers || busy) return
    setBusy(true)
    setError('')
    try {
      const bytes = await tableWorkbook([headers, ...data.rows])
      if (!mounted.current) return
      const current = await client.chat.dataView(target)
      if (!mounted.current) return
      if (!current || current.expiresAt !== data.expiresAt || current.expiresAt <= Date.now()) return expire()
      downloadWorkbook(bytes)
    } catch {
      if (mounted.current) setError('导出失败，请重新打开预览后重试。')
    } finally { if (mounted.current) setBusy(false) }
  }

  async function remove() {
    if (busy || !confirm) return
    setBusy(true)
    try {
      const response = await client.chat.discardDataView(target)
      if (!mounted.current) return
      if (response.removed) onRemove()
      else expire()
    } catch { if (mounted.current) setError('无法清除分析结果，请重试。') }
    finally { if (mounted.current) { setBusy(false); setConfirm(false) } }
  }

  return (
    <DialogContent className="flex max-h-[90vh] min-w-0 flex-col gap-3 overflow-y-auto sm:max-w-5xl" data-testid="data-dialog">
      <DialogHeader className="pr-8">
        <DialogTitle>{t(title(result))}</DialogTitle>
        <DialogDescription>{t('结果仅在本机临时保留，来源表格过期或清除后失效。')}</DialogDescription>
      </DialogHeader>
      {result.partial && <p className="text-muted-foreground text-xs">{t('来源表格不完整，结果只涵盖已采集的数据。')}</p>}
      {data && headers && <ResultGrid view={{ ...data, headers, matched: data.rows.length }} page={page} setPage={setPage}
        footer={t('{rows} 行 × {columns} 列', { rows: data.rows.length, columns: headers.length })} />}
      {error && <p role="alert" className="text-destructive">{t(error)}</p>}
      {!data && !error && <Spinner aria-label={t('加载中')} />}
      {data && <DialogFooter>
        {confirm ? <>
          <p className="mr-auto self-center">{t('清除分析结果？来源表格与已导出文件会保留。')}</p>
          <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>{t('取消')}</Button>
          <Button data-testid="data-confirm-clear" variant="destructive" disabled={busy} onClick={remove}>{t('确认清除')}</Button>
        </> : <>
          <Button data-testid="data-clear" variant="ghost" disabled={busy} onClick={() => setConfirm(true)}>
            <Trash2 />{t('清除结果')}
          </Button>
          {result.exportReady && <Button data-testid="data-export" disabled={busy || !data.rows.length} onClick={download}>
            {busy ? <Spinner /> : <FileSpreadsheet />}{t('导出 Excel')}
          </Button>}
        </>}
      </DialogFooter>}
    </DialogContent>
  )
}
