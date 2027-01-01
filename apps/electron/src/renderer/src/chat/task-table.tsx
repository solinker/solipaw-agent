import { useEffect, useMemo, useRef, useState } from 'react'
import { FileSpreadsheet, Link2, Table2, Trash2 } from 'lucide-react'
import { joinTables, taskTableLimits } from '@solipaw/task-data'
import type { CollectionStats, TaskTableSource } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { Input } from '@solipaw/ui/components/input'
import { Spinner } from '@solipaw/ui/components/spinner'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from '@/providers/desktop-provider'
import { tableWorkbook } from './table-export'
import { downloadWorkbook } from './table-export-button'
import { TableControls, type TableSettings } from './table-controls'
import { TableJoin, emptyLink, type LinkSettings } from './table-join'
import { useTableSource, unavailable, type Target } from './table-source'
import { tableView } from './table-view'
import { ResultGrid } from './result-grid'

const reasons: Record<NonNullable<CollectionStats['reason']>, string> = {
  interrupted: '采集已中断。',
  schema: '表头或列结构发生变化。',
  limit: '已达到本机表格容量上限。',
  empty: '当前页没有数据行。',
  unavailable: '无法继续读取表格。',
  next: '未找到可安全继续的下一页。',
  stale: '页面已变化，无法核对当前页。',
}
const defaults: TableSettings = { filters: [], sort: [] }

export function TaskTableResult({ target, stats }: { target: Target; stats: CollectionStats }) {
  const { t } = useLocale()
  const { generation } = useCore()
  const [open, setOpen] = useState(false)
  const [removed, setRemoved] = useState(false)
  const partial = stats.status !== 'complete'
  return (
    <section data-testid="collection-result" className="bg-card flex flex-wrap items-center gap-3 rounded-xl border p-3 text-sm">
      <Table2 className="text-primary size-5 shrink-0" />
      <div className="min-w-44 flex-1 space-y-1">
        <p className="font-medium">{t(partial ? '已采集部分表格' : '已采集表格')}</p>
        <p className="text-muted-foreground text-xs tabular-nums">
          {t('已采集 {pages}/{requested} 页 · {rows} 行 · {duplicates} 行重复', {
            pages: stats.pages, requested: stats.requested, rows: stats.rows, duplicates: stats.duplicates,
          })}
        </p>
        {partial && <p className="text-muted-foreground text-xs">{t(reasons[stats.reason ?? 'interrupted'])}</p>}
        {removed && <p role="status" className="text-muted-foreground text-xs">{t('已清除本机表格。')}</p>}
      </div>
      {!removed && stats.rows > 0 && <Button size="sm" variant="outline" data-testid="collection-preview"
        onClick={() => setOpen(true)}>{t('预览与导出')}</Button>}
      {open && <Dialog open onOpenChange={setOpen}>
        <Preview key={[generation, target.scope, target.id, target.replyId].join('/')} target={target} stats={stats} onRemoved={() => { setOpen(false); setRemoved(true) }} />
      </Dialog>}
    </section>
  )
}

function Preview({ target, stats, onRemoved }: { target: Target; stats: CollectionStats; onRemoved(): void }) {
  const { t } = useLocale()
  const { client } = useCore()
  const { scope, id, replyId } = target
  const [unique, setUnique] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [settings, setSettings] = useState<TableSettings>(defaults)
  const [link, setLink] = useState<LinkSettings>()
  const [sources, setSources] = useState<TaskTableSource[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const mounted = useRef(false)
  const left = useTableSource(target, unique)
  const right = useTableSource({ scope, id, replyId: link?.replyId ?? '' }, unique)
  const data = left?.table
  const locked = busy || confirm
  const joining = !!link?.replyId

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function toggleLink() {
    if (link) return changeLink(undefined)
    setBusy(true)
    setError('')
    try {
      const available = await client.chat.taskTableSources(target)
      if (!mounted.current) return
      setSources(available)
      setLink(emptyLink)
    } catch { setError('无法读取本机表格，请重新打开预览。') }
    finally { setBusy(false) }
  }

  function changeLink(next?: LinkSettings) {
    if (link?.replyId !== next?.replyId && data) {
      // A new right table may have unrelated columns at the same indices.
      const width = data.headers.length
      setSettings({
        filters: settings.filters.filter(rule => rule.column < width),
        sort: settings.sort.filter(rule => rule.column < width),
        summary: settings.summary && settings.summary.column < width && (settings.summary.groupBy ?? -1) < width
          ? settings.summary : undefined,
      })
    }
    setLink(next)
    setError('')
    setPage(0)
  }

  const source = useMemo(() => {
    if (!data || !link?.replyId) return { table: data }
    if (!right?.table) return { error: right?.error }
    if (link.leftColumn < 0 || link.rightColumn < 0) return { error: '请分别选择当前表和关联表的匹配列。' }
    try { return { table: joinTables(data, right.table, link) } }
    catch (cause) {
      return { error: cause instanceof RangeError ? '关联结果超出表格容量，请调整匹配列或去重。' : '无法关联，请检查列设置。' }
    }
  }, [data, link, right])
  const result = useMemo(() => {
    if (!source.table) return { error: source.error }
    try { return { view: tableView(source.table, settings, search, t) } }
    catch (cause) {
      return { error: cause instanceof RangeError ? '汇总结果超出容量，请减少分组。' : '请填写有效的数值筛选条件。' }
    }
  }, [source, settings, search, t])
  const view = result.view
  const problem = left?.error || result.error || error

  async function download() {
    if (!data || !view?.rows.length || locked) return
    setBusy(true)
    setError('')
    try {
      const bytes = await tableWorkbook([view.headers, ...view.rows])
      if (!mounted.current) return
      const expected = [{ replyId, expiresAt: data.expiresAt }]
      if (link?.replyId && right?.table) expected.push({ replyId: link.replyId, expiresAt: right.table.expiresAt })
      const current = await Promise.all(expected.map(entry =>
        client.chat.taskTable({ scope, id, replyId: entry.replyId, unique })))
      if (!mounted.current) return
      if (current.some((table, i) => !table || table.expiresAt !== expected[i].expiresAt || table.expiresAt <= Date.now())) {
        setError(unavailable)
        return
      }
      downloadWorkbook(bytes)
    } catch {
      setError('导出失败，请重新打开预览后重试。')
    } finally { setBusy(false) }
  }

  async function remove() {
    if (busy || !confirm) return
    setBusy(true)
    try {
      const result = await client.chat.discardTable(target)
      if (result.removed) onRemoved()
      else setError(unavailable)
    } catch { setError('无法清除表格，请重试。') }
    finally { setBusy(false); setConfirm(false) }
  }

  return (
    <DialogContent className="flex max-h-[90vh] min-w-0 flex-col gap-3 overflow-y-auto sm:max-w-5xl" data-testid="collection-dialog">
      <DialogHeader className="pr-8">
        <DialogTitle>{t(stats.status === 'complete' ? '表格预览' : '部分表格预览')}</DialogTitle>
        <DialogDescription>{t('本机内存最多保留最近 8 份表格，每份最长 30 分钟。退出、切换工作空间、删除对话或撤销插件权限会清除数据。')}</DialogDescription>
      </DialogHeader>
      {data && error !== unavailable && <>
        <div className="flex flex-wrap items-center gap-3">
          <Input type="search" className="min-w-36 flex-1" placeholder={t('搜索表格内容')} aria-label={t('搜索表格内容')}
            maxLength={taskTableLimits.cellCharacters} value={search} disabled={locked}
            onChange={e => { setSearch(e.target.value); setPage(0) }} />
          <label className="flex items-center gap-2">
            <Checkbox data-testid="collection-unique" checked={unique} disabled={locked || (!stats.duplicates && !joining && !unique)}
              onCheckedChange={value => { setPage(0); setUnique(value); setError('') }} />
            {t(joining ? '两表分别去重' : '完全相同的行仅保留首条')}
          </label>
          <Button size="sm" variant={link ? 'secondary' : 'outline'} disabled={locked} aria-expanded={!!link}
            data-testid="collection-join" onClick={toggleLink}>
            <Link2 />{t(link ? '取消关联' : '关联表格')}
          </Button>
        </div>
        {link && <TableJoin sources={sources} left={data.headers} right={right?.table?.headers} value={link}
          onChange={changeLink} disabled={locked} />}
        {source.table && <TableControls headers={source.table.headers} settings={settings} disabled={locked}
          onChange={value => { setSettings(value); setPage(0); setError('') }} />}
        {view && <ResultGrid view={view} page={page} setPage={setPage} />}
      </>}
      {problem && <p role="alert" className="text-destructive">{t(problem)}</p>}
      {!view && !problem && <Spinner aria-label={t('加载中')} />}
      {data && error !== unavailable && <DialogFooter>
        {confirm ? <>
          <p className="mr-auto self-center">{t(joining ? '只清除当前表，关联表和已导出的文件会保留。' : '清除这次采集的全部数据？已导出的文件会保留。')}</p>
          <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>{t('取消')}</Button>
          <Button data-testid="collection-confirm-clear" variant="destructive" disabled={busy} onClick={remove}>{t('确认清除')}</Button>
        </> : <>
          <Button data-testid="collection-clear" variant="ghost" disabled={busy} onClick={() => setConfirm(true)}>
            <Trash2 />{t('清除表格')}
          </Button>
          <Button data-testid="collection-export" disabled={busy || !view?.rows.length} onClick={download}>
            {busy ? <Spinner /> : <FileSpreadsheet />}{t(settings.summary ? '导出汇总' : '导出 Excel')}
          </Button>
        </>}
      </DialogFooter>}
    </DialogContent>
  )
}
