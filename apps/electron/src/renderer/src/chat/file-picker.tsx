import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAui } from '@assistant-ui/react'
import { FileSpreadsheet, FolderOpen, Trash2 } from 'lucide-react'
import {
  fileMaxBytes, type ChatDraft, type DatasetSource, type FileInput, type FilePreview, type ModelSelection,
} from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { NativeSelect, NativeSelectOption } from '@solipaw/ui/components/native-select'
import { Spinner } from '@solipaw/ui/components/spinner'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'
import { useCore, useCoreQuery } from '@/providers/desktop-provider'
import { useChats } from './provider'
import { ResultGrid } from './result-grid'

interface Props {
  scope: string
  id?: string
  fields: Pick<ChatDraft, 'profileId' | 'browserTarget' | 'groupId'>
  selection: ModelSelection | null
  revision: number
  disabled: boolean
  onChange(): void
}

type Table = NonNullable<FilePreview['table']>
type Preview =
  | { kind: 'file'; name: string; input: FileInput; sheets: string[]; table?: Table }
  | { kind: 'source'; source: DatasetSource; table: Table }

const expired = '文件已失效，请重新导入。'
const unreadable = '无法读取文件，请重新选择。'

// Keep the original bytes pinned to the preview. Paths and file names never cross the bridge.
function read(file: File, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => reader.abort()
    signal.addEventListener('abort', abort, { once: true })
    reader.onloadend = () => {
      signal.removeEventListener('abort', abort)
      const data = reader.result
      if (typeof data === 'string') resolve(data.slice(data.indexOf(',') + 1))
      else reject(new Error(unreadable))
    }
    reader.readAsDataURL(file.slice(0, file.size, 'application/octet-stream'))
  })
}

export function FilePicker(props: Props) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  return <>
    <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" data-testid="file-tools-picker"
      aria-haspopup="dialog" aria-expanded={open} disabled={props.disabled} onClick={() => setOpen(true)}>
      <FileSpreadsheet className="size-3.5" />{t('文件')}
    </Button>
    {open && !props.disabled && <FileDialog {...props} close={() => setOpen(false)} />}
  </>
}

function FileDialog({ scope, id, fields, selection, revision, onChange, close }: Props & { close(): void }) {
  const { t, locale } = useLocale()
  const { client } = useCore()
  const { onIndex } = useChats()
  const navigate = useNavigate()
  const aui = useAui()
  const files = useCoreQuery(core => id ? core.chat.fileSources({ scope, id }) : Promise.resolve([]), [scope, id])
  const [now, setNow] = useState(Date.now)
  const sources = (files.data ?? []).filter(source => source.expiresAt > now)
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState<'reading' | 'writing'>()
  const [confirm, setConfirm] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  const writing = busy === 'writing'
  const table = preview?.table
  const source = preview?.kind === 'source' ? preview.source : undefined
  const earliest = Math.min(...sources.map(row => row.expiresAt), source?.expiresAt ?? Infinity)
  useLayoutEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (!Number.isFinite(earliest)) return
    const timer = window.setTimeout(() => {
      const time = Date.now()
      setNow(time)
      if (source && source.expiresAt <= time) {
        setPreview(undefined)
        setConfirm(false)
        setError(expired)
      }
    }, Math.max(1, earliest - Date.now()))
    return () => window.clearTimeout(timer)
  }, [earliest, now, source])

  async function run(mode: 'reading' | 'writing', work: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(mode)
    setError('')
    setConfirm(false)
    setPage(0)
    try {
      await work(controller.signal)
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : unreadable)
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(undefined)
    }
  }

  async function inspect(name: string, params: FileInput, signal: AbortSignal, sheets: string[] = []) {
    setPreview({ kind: 'file', name, input: params, sheets })
    const result = await client.chat.previewFile(params, { signal })
    if (signal.aborted) return
    const selected = params.format === 'xlsx' && result.table ? { ...params, sheet: result.sheet } : params
    setPreview({ kind: 'file', name, input: selected, sheets: result.sheets, table: result.table })
  }

  function choose(file: File) {
    void run('reading', async signal => {
      setPreview(undefined)
      const format = file.name.match(/\.(xlsx|csv|json)$/i)?.[1].toLowerCase()
      if (format !== 'xlsx' && format !== 'csv' && format !== 'json') throw new Error('请选择 XLSX、CSV 或 JSON 文件。')
      if (!file.size) throw new Error('文件没有可导入的数据。')
      if (file.size > fileMaxBytes) throw new Error('文件不能超过 4 MiB。')
      const content = await read(file, signal)
      if (!signal.aborted) await inspect(file.name, { scope, revision, format, content }, signal)
    })
  }

  function view(row: DatasetSource) {
    if (!id) return
    void run('reading', async signal => {
      setPreview(undefined)
      const data = await client.chat.fileTable({ scope, id, datasetId: row.datasetId }, { signal })
      if (!data || row.expiresAt <= Date.now()) {
        files.refresh()
        throw new Error(expired)
      }
      if (!signal.aborted) setPreview({ kind: 'source', source: row, table: data })
    })
  }

  function discard() {
    if (!id || !source || !confirm) return
    void run('writing', async signal => {
      const result = await client.chat.discardFile({ scope, id, datasetId: source.datasetId }, { signal })
      if (signal.aborted) return
      onChange()
      setPreview(undefined)
      files.mutate(list => list.filter(row => row.datasetId !== source.datasetId))
      if (!result.removed) setError(expired)
    })
  }

  function commit() {
    if (preview?.kind !== 'file' || !preview.table) return
    void run('writing', async signal => {
      const result = await client.chat.importFile({
        ...preview.input, ...fields, id, message: aui.composer.getState().text,
      }, { signal })
      if (signal.aborted) return
      onChange()
      onIndex(result.index)
      close()
      if (!id) navigate('/chat/' + result.id, { replace: true, state: { importScope: scope, importSelection: selection } })
      toast.add({ type: 'success', title: t('已导入第 {n} 份表格。', { n: result.source.ordinal }) })
    })
  }

  return <Dialog open onOpenChange={next => { if (!next && !writing) close() }}>
    <DialogContent data-testid="file-dialog" showCloseButton={!writing}
      className={'flex max-h-[85vh] min-w-0 flex-col overflow-y-auto ' + (table ? 'sm:max-w-4xl' : 'sm:max-w-lg')}>
      <DialogHeader className="pr-8">
        <DialogTitle>{t('本地文件')}</DialogTitle>
        <DialogDescription>{t('表格仅在本机保留，最长 30 分钟。要让助手分析，请启用数据工具并在「数据」中选择表格。')}</DialogDescription>
      </DialogHeader>
      <input hidden type="file" ref={input} accept=".xlsx,.csv,.json" data-testid="file-input" disabled={!!busy}
        onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) choose(file)
        }} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" disabled={!!busy} onClick={() => input.current?.click()}>
          <FolderOpen />{t('选择文件')}
        </Button>
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
          {preview?.kind === 'file' ? <bdi>{preview.name}</bdi> : t('XLSX、CSV 或 JSON，最大 4 MiB')}
        </span>
        {busy && <Spinner aria-label={t('处理中')} />}
      </div>
      {preview?.kind === 'file' && !!preview.sheets.length && <label className="flex items-center gap-3">
        <span className="shrink-0">{t('工作表')}</span>
        <NativeSelect data-testid="file-sheet" className="min-w-0 flex-1" value={preview.input.sheet ?? ''} disabled={!!busy}
          onChange={event => {
            const sheet = Number(event.target.value)
            void run('reading', signal => inspect(preview.name, { ...preview.input, sheet }, signal, preview.sheets))
          }}>
          <NativeSelectOption value="" disabled>{t('选择工作表')}</NativeSelectOption>
          {preview.sheets.map((name, i) => <NativeSelectOption value={i} key={i}>{name}</NativeSelectOption>)}
        </NativeSelect>
      </label>}
      {!preview && !busy && <div className="space-y-2">
        <p className="text-muted-foreground text-xs">{t('当前对话已导入的表格')}</p>
        {files.status === 'loading' && <Spinner />}
        {files.status === 'error' && <p role="alert">{t('无法获取可用表格，请重新打开选择器。')}</p>}
        {files.status === 'ready' && !sources.length && <p className="text-muted-foreground text-xs">{t('当前对话暂无可用表格。')}</p>}
        {sources.map(row => <Button type="button" key={row.datasetId} variant="outline" onClick={() => view(row)}
          className="w-full justify-between gap-2" data-testid={'file-source-' + row.ordinal}>
          {t('第 {n} 份 · {rows} 行 × {columns} 列', { n: row.ordinal, rows: row.rows, columns: row.columns })}
          <span className="text-muted-foreground text-xs tabular-nums">{new Date(row.updatedAt).toLocaleTimeString(locale)}</span>
        </Button>)}
      </div>}
      {preview?.kind === 'file' && preview.input.format === 'xlsx' && table &&
        <p className="text-muted-foreground text-xs">{t('跳过隐藏行列和空行。公式只读取上次保存的结果，可能不是最新值。')}</p>}
      {table && <ResultGrid view={{ ...table, matched: table.rows.length }} page={page} setPage={setPage}
        footer={t('{rows} 行 × {columns} 列', { rows: table.rows.length, columns: table.headers.length })} />}
      {error && <p role="alert" className="text-destructive text-sm">{t(error)}</p>}
      <DialogFooter>
        {confirm ? <>
          <p className="mr-auto self-center text-xs">{t('清除该表格和相关分析结果？原文件会保留。')}</p>
          <Button type="button" variant="outline" onClick={() => setConfirm(false)}>{t('取消')}</Button>
          <Button type="button" data-testid="file-confirm-discard" variant="destructive" onClick={discard}>{t('确认清除')}</Button>
        </> : <>
          {preview && <Button type="button" disabled={!!busy} variant="ghost" className="mr-auto" onClick={() => {
            setPreview(undefined)
            setError('')
          }}>{t('返回列表')}</Button>}
          <Button type="button" variant="outline" disabled={writing} onClick={close}>{t('关闭')}</Button>
          {source && <Button type="button" variant="destructive" disabled={!!busy} onClick={() => setConfirm(true)}
            data-testid="file-discard"><Trash2 />{t('清除表格')}</Button>}
          {preview?.kind === 'file' && <Button type="button" disabled={!!busy || !table} data-testid="file-import"
            onClick={commit}>{t('确认导入')}</Button>}
        </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
