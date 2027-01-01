'use client'

import { useRef, useState, type FormEvent } from 'react'
import { Plus, Search } from 'lucide-react'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@solipaw/ui/components/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@solipaw/ui/components/table'
import { CatalogFeedback, CatalogPagination, Labeled, errorMessage, formText, useCatalog } from '@/components/catalog-ui'
import { DeleteRecordButton } from '@/components/delete-record-button'
import { ConfirmDialog, Notice, PageHeader } from '@/components/ops-ui'
import { ops, type PageResult } from '@/lib/ops'
import { collection, gpuOptions, platformLabels, statusLabels, type GpuRow } from './gpu-options'
import { GpuEditor } from './gpu-editor'

export function GpuCatalog() {
  const [query, setQuery] = useState({ term: '', platform: '', status: '', page: 1 })
  const [editor, setEditor] = useState<GpuRow | 'new' | null>(null)
  const [confirmation, setConfirmation] = useState<GpuRow | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const addButton = useRef<HTMLButtonElement>(null)
  const params = new URLSearchParams({ depth: '0', limit: '20', page: String(query.page), sort: 'name' })
  if (query.term) {
    for (const [index, field] of ['name', 'gpuId', 'vendor', 'webglRenderer'].entries()) {
      params.set('where[or][' + index + '][' + field + '][contains]', query.term)
    }
  }
  if (query.platform) params.set('where[platform][equals]', query.platform)
  if (query.status) params.set('where[status][equals]', query.status)
  const result = useCatalog<PageResult<GpuRow>>(collection + '?' + params)

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const filters = new FormData(event.currentTarget)
    const next = { term: formText(filters, 'term'), platform: formText(filters, 'platform'), status: formText(filters, 'status'), page: 1 }
    if (next.term === query.term && next.platform === query.platform && next.status === query.status && query.page === 1) {
      result.reload()
    } else {
      setQuery(next)
    }
  }

  function refreshAfterWrite(message: string) {
    setError('')
    setNotice(message)
    result.reload()
  }

  function deleted() {
    if (query.page > 1 && result.data?.docs.length === 1) {
      setQuery(current => ({ ...current, page: current.page - 1 }))
    }
    refreshAfterWrite('GPU 已删除。')
    requestAnimationFrame(() => addButton.current?.focus())
  }

  async function updateStatus() {
    if (!confirmation || busy) return
    const status = confirmation.status === 'active' ? 'retired' : 'active'
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await ops(collection + '/' + confirmation.id, { method: 'PATCH', body: { status } })
      refreshAfterWrite(status === 'retired' ? 'GPU 已下线。' : 'GPU 已启用。')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
      setConfirmation(null)
    }
  }

  return <div className="space-y-5">
    <PageHeader title="指纹 GPU" description="管理指纹编辑器可用的显卡型号、图形标识与随机选型权重。"
      actions={<Button ref={addButton} type="button" onClick={() => setEditor('new')}><Plus aria-hidden />新增 GPU</Button>} />
    <Notice error>{error}</Notice>
    <Notice>{notice}</Notice>
    <section className="overflow-hidden rounded-xl border bg-card" aria-label="指纹 GPU 列表">
      <form className="flex flex-wrap items-end gap-3 border-b p-4" onSubmit={search}>
        <Labeled label="搜索 GPU" htmlFor="gpu-search">
          <Input id="gpu-search" name="term" type="search" placeholder="型号、标识、厂商或渲染器" maxLength={512} />
        </Labeled>
        <Labeled label="系统筛选" htmlFor="gpu-filter-platform">
          <NativeSelect name="platform" id="gpu-filter-platform" defaultValue="">
            <NativeSelectOption value="">全部系统</NativeSelectOption>
            {gpuOptions.platform.map(option => <NativeSelectOption key={option.value} value={option.value}>{option.label}</NativeSelectOption>)}
          </NativeSelect>
        </Labeled>
        <Labeled label="状态筛选" htmlFor="gpu-filter-status">
          <NativeSelect name="status" id="gpu-filter-status" defaultValue="">
            <NativeSelectOption value="">全部状态</NativeSelectOption>
            {gpuOptions.status.map(option => <NativeSelectOption key={option.value} value={option.value}>{option.label}</NativeSelectOption>)}
          </NativeSelect>
        </Labeled>
        <Button type="submit" variant="outline"><Search aria-hidden />查询</Button>
      </form>
      <CatalogFeedback {...result} />
      {result.data && <>
        <Table>
          <TableHeader><TableRow className="bg-muted/40">
            <TableHead className="pl-4">型号</TableHead><TableHead>系统</TableHead><TableHead>来源可信度</TableHead>
            <TableHead className="text-right">份额</TableHead><TableHead>状态</TableHead>
            <TableHead className="pr-4 text-right">操作</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {result.data.docs.map(gpu => <TableRow key={gpu.id}>
              <TableCell className="pl-4">
                <div className="max-w-44 truncate font-medium sm:max-w-96" title={gpu.name}>{gpu.name}</div>
                <div className="max-w-44 truncate text-xs text-muted-foreground sm:max-w-96" title={gpu.gpuId}>
                  {gpu.vendor} · {gpu.gpuId}
                </div>
              </TableCell>
              <TableCell>{platformLabels[gpu.platform]}</TableCell>
              <TableCell>{gpuOptions.evidence.find(option => option.value === gpu.evidence)?.label ?? gpu.evidence}</TableCell>
              <TableCell className="text-right tabular-nums">{gpu.steamSharePct == null ? '—' : gpu.steamSharePct + '%'}</TableCell>
              <TableCell><Badge variant={gpu.status === 'active' ? 'default' : 'secondary'}>{statusLabels[gpu.status]}</Badge></TableCell>
              <TableCell className="pr-4"><div className="flex justify-end gap-1">
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditor(gpu)}>
                  编辑<span className="sr-only"> {gpu.name}</span>
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={gpu.status !== 'active' && gpu.platform === 'android'}
                  onClick={() => setConfirmation(gpu)}>
                  {gpu.status === 'active' ? '下线' : '启用'}<span className="sr-only"> {gpu.name}</span>
                </Button>
                <DeleteRecordButton resource={collection} id={gpu.id} label={gpu.name} disabled={busy} onDeleted={deleted} />
              </div></TableCell>
            </TableRow>)}
            {!result.data.docs.length && <TableRow><TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
              没有符合条件的 GPU
            </TableCell></TableRow>}
          </TableBody>
        </Table>
        <CatalogPagination data={result.data} onPageChange={page => setQuery(current => ({ ...current, page }))} />
      </>}
    </section>
    {editor && <GpuEditor gpu={editor === 'new' ? undefined : editor} onClose={() => setEditor(null)} onSaved={refreshAfterWrite} />}
    {confirmation && <ConfirmDialog open busy={busy} destructive={confirmation.status === 'active'}
      title={(confirmation.status === 'active' ? '下线' : '启用') + '「' + confirmation.name + '」？'}
      description={confirmation.status === 'active'
        ? '新配置将无法选择此型号。现有指纹仍能识别原有图形标识。'
        : '启用后桌面端将收到此型号。请确认 WebGL 标识已用真实内核试验，启用后系统与 WebGL 标识将锁定。'}
      confirmLabel={confirmation.status === 'active' ? '下线 GPU' : '启用 GPU'}
      onOpenChange={open => { if (!open) setConfirmation(null) }} onConfirm={() => void updateStatus()} />}
  </div>
}
