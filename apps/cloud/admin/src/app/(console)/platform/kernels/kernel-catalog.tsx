'use client'

import { useRef, useState, type FormEvent } from 'react'
import { Plus, Search } from 'lucide-react'
import { browserKernelIdentitySchema, type BrowserKernelPlatform } from '@solipaw/contracts'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { NativeSelect, NativeSelectOption } from '@solipaw/ui/components/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@solipaw/ui/components/table'
import { CatalogFeedback, CatalogPagination, FormDialog, Labeled, errorMessage, formText, useCatalog } from '@/components/catalog-ui'
import { DeleteRecordButton } from '@/components/delete-record-button'
import { ConfirmDialog, FormSection, Notice, PageHeader } from '@/components/ops-ui'
import { ops, type PageResult } from '@/lib/ops'

type Kernel = {
  id: number
  milestone: string
  engine: 'gecko' | 'chromium'
  version: string
  enabled: boolean
  macArm64: boolean
  macX64: boolean
  winX64: boolean
  linuxX64: boolean
}

const collection = 'browser-kernels'
const platformFields = {
  'mac-arm64': { field: 'macArm64', label: 'macOS（Apple 芯片）' },
  'mac-x64': { field: 'macX64', label: 'macOS（Intel）' },
  'win-x64': { field: 'winX64', label: 'Windows x64' },
  'linux-x64': { field: 'linuxX64', label: 'Linux x64' },
} as const satisfies Record<BrowserKernelPlatform, { field: keyof Kernel; label: string }>
const platforms = Object.values(platformFields)
const platformLabels = (kernel: Kernel) => platforms.filter(platform => kernel[platform.field]).map(platform => platform.label)

export function KernelCatalog() {
  const [query, setQuery] = useState({ term: '', status: '', page: 1 })
  const [editor, setEditor] = useState<Kernel | 'new' | null>(null)
  const [confirmation, setConfirmation] = useState<Kernel | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const addButton = useRef<HTMLButtonElement>(null)
  const params = new URLSearchParams({ depth: '0', limit: '20', page: String(query.page), sort: '-id' })
  if (query.term) {
    params.set('where[or][0][milestone][contains]', query.term)
    params.set('where[or][1][version][contains]', query.term)
  }
  if (query.status) params.set('where[enabled][equals]', query.status)
  const result = useCatalog<PageResult<Kernel>>(collection + '?' + params)

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const filters = new FormData(event.currentTarget)
    const next = { term: formText(filters, 'term'), status: formText(filters, 'status'), page: 1 }
    if (next.term === query.term && next.status === query.status && query.page === 1) {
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
    refreshAfterWrite('内核已删除。')
    requestAnimationFrame(() => addButton.current?.focus())
  }

  async function updateStatus() {
    if (!confirmation || busy) return
    const enabled = !confirmation.enabled
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await ops(collection + '/' + confirmation.id, { method: 'PATCH', body: { enabled } })
      refreshAfterWrite(enabled ? '内核已启用。' : '内核已停用。')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
      setConfirmation(null)
    }
  }

  return <div className="space-y-5">
    <PageHeader title="浏览器内核" description="维护 Chromium 和 Firefox 版本以及各平台安装包状态。"
      actions={<Button ref={addButton} type="button" onClick={() => setEditor('new')}><Plus aria-hidden />新增内核</Button>} />
    <Notice error>{error}</Notice>
    <Notice>{notice}</Notice>
    <section className="overflow-hidden rounded-xl border bg-card" aria-label="浏览器内核列表">
      <form className="flex flex-wrap items-end gap-3 border-b p-4" onSubmit={search}>
        <Labeled label="搜索内核" htmlFor="kernel-search">
          <Input id="kernel-search" name="term" type="search" placeholder="大版本或详细版本" maxLength={100} />
        </Labeled>
        <Labeled label="状态" htmlFor="kernel-filter-status">
          <NativeSelect name="status" id="kernel-filter-status" defaultValue="">
            <NativeSelectOption value="">全部状态</NativeSelectOption>
            <NativeSelectOption value="true">已启用</NativeSelectOption>
            <NativeSelectOption value="false">已停用</NativeSelectOption>
          </NativeSelect>
        </Labeled>
        <Button type="submit" variant="outline"><Search aria-hidden />查询</Button>
      </form>
      <CatalogFeedback {...result} />
      {result.data && <>
        <Table>
          <TableHeader><TableRow className="bg-muted/40">
            <TableHead className="pl-4">内核</TableHead><TableHead>已发布的平台</TableHead><TableHead>状态</TableHead>
            <TableHead className="pr-4 text-right">操作</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {result.data.docs.map(kernel => {
              const labels = platformLabels(kernel)
              return <TableRow key={kernel.id}>
                <TableCell className="pl-4">
                  <div className="font-medium">{kernel.milestone}</div>
                  <div className="font-mono text-xs text-muted-foreground">{kernel.engine === 'gecko' ? 'Firefox' : 'Chromium'} {kernel.version}</div>
                </TableCell>
                <TableCell>
                  {labels.length ? <div className="flex max-w-xl flex-wrap gap-1">
                    {labels.map(label => <Badge key={label} variant="outline">{label}</Badge>)}
                  </div> : <span className="text-muted-foreground">未登记</span>}
                </TableCell>
                <TableCell><Badge variant={kernel.enabled ? 'default' : 'secondary'}>
                  {kernel.enabled ? '已启用' : '已停用'}
                </Badge></TableCell>
                <TableCell className="pr-4"><div className="flex justify-end gap-1">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditor(kernel)}>
                    编辑<span className="sr-only"> {kernel.milestone}</span>
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={!kernel.enabled && !labels.length}
                    onClick={() => setConfirmation(kernel)}>
                    {kernel.enabled ? '停用' : '启用'}<span className="sr-only"> {kernel.milestone}</span>
                  </Button>
                  <DeleteRecordButton resource={collection} id={kernel.id} label={kernel.milestone} disabled={busy} onDeleted={deleted} />
                </div></TableCell>
              </TableRow>
            })}
            {!result.data.docs.length && <TableRow><TableCell colSpan={4} className="h-24 text-center text-muted-foreground">
              没有符合条件的内核
            </TableCell></TableRow>}
          </TableBody>
        </Table>
        <CatalogPagination data={result.data} onPageChange={page => setQuery(current => ({ ...current, page }))} />
      </>}
    </section>
    {editor && <KernelEditor kernel={editor === 'new' ? undefined : editor} onClose={() => setEditor(null)}
      onSaved={refreshAfterWrite} />}
    {confirmation && <ConfirmDialog open busy={busy} destructive={confirmation.enabled}
      title={(confirmation.enabled ? '停用' : '启用') + ' ' + confirmation.milestone + '？'}
      description={confirmation.enabled
        ? '此版本将从新指纹的可选列表移除。已安装的内核可以继续使用。'
        : '请确认以下平台的安装包与清单已发布：' + platformLabels(confirmation).join('、') + '。'}
      confirmLabel={confirmation.enabled ? '停用内核' : '启用内核'}
      onOpenChange={open => { if (!open) setConfirmation(null) }} onConfirm={() => void updateStatus()} />}
  </div>
}

function KernelEditor({ kernel, onClose, onSaved }: {
  kernel?: Kernel
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const [engine, setEngine] = useState<Kernel['engine']>(kernel?.engine ?? 'chromium')
  const initialPlatforms = platforms.filter(platform => kernel?.[platform.field]).map(platform => platform.field)
  const [selected, setSelected] = useState<Set<typeof platforms[number]['field']>>(() => new Set(initialPlatforms))

  async function save(form: FormData) {
    const milestone = kernel?.milestone ?? formText(form, 'milestone')
    const version = formText(form, 'version')
    if (!browserKernelIdentitySchema.safeParse({ milestone, engine, version }).success)
      throw new Error('请核对内核类型、大版本和详细版本。')
    if (kernel?.enabled && !selected.size) throw new Error('请至少保留一个发布平台，或先停用此内核。')
    const available = Object.fromEntries(platforms.map(platform => [platform.field, selected.has(platform.field)]))
    const body = { milestone, engine, version, ...available, ...(kernel ? {} : { enabled: false }) }
    await ops(kernel ? collection + '/' + kernel.id : collection, { method: kernel ? 'PATCH' : 'POST', body })
    onSaved(kernel ? '内核配置已保存。' : '内核已新增，等待启用。')
  }

  return <FormDialog title={kernel ? '编辑浏览器内核' : '新增浏览器内核'}
    description="先发布安装包和清单，再登记已发布的平台。"
    confirmLabel="保存内核" onSave={save} onClose={onClose} dirtyInputs={platforms.map(platform => selected.has(platform.field)).join(',')}
    beforeSave={kernel?.enabled ? { title: '更新已启用的内核？', description: '版本与平台变更将用于后续内核选择。请核对安装包和清单。' } : undefined}>
    <FormSection title="版本" columns={2}>
      <Labeled label="内核类型" htmlFor="kernel-engine">
        <NativeSelect id="kernel-engine" name="engine" disabled={!!kernel} value={engine}
          onChange={event => {
            setEngine(event.target.value === 'gecko' ? 'gecko' : 'chromium')
            setSelected(new Set())
          }}>
          <NativeSelectOption value="chromium">Chromium</NativeSelectOption>
          <NativeSelectOption value="gecko">Firefox（Gecko）</NativeSelectOption>
        </NativeSelect>
      </Labeled>
      <Labeled label="大版本" htmlFor="kernel-milestone">
        <Input id="kernel-milestone" name="milestone" placeholder={engine === 'gecko' ? 'f162' : 'm159'} maxLength={5}
          required readOnly={!!kernel} defaultValue={kernel?.milestone} />
      </Labeled>
      <Labeled label="详细版本" htmlFor="kernel-version" description="第一段数字需与大版本一致。">
        <Input id="kernel-version" name="version" placeholder={engine === 'gecko' ? '162.0.1' : '159.0.8154.59'} maxLength={50}
          required defaultValue={kernel?.version} aria-describedby="kernel-version-description" />
      </Labeled>
    </FormSection>
    <FormSection title="安装包已发布的平台" columns={2}>
      {platforms.map(({ field, label }) => <Label key={field} htmlFor={'kernel-' + field} className="min-h-10 gap-2 rounded-lg border px-3">
        <Checkbox disabled={engine === 'gecko' && field !== 'macArm64'} id={'kernel-' + field} aria-labelledby={'kernel-label-' + field} checked={selected.has(field)} onCheckedChange={checked => {
          setSelected(current => {
            const next = new Set(current)
            if (checked) next.add(field)
            else next.delete(field)
            return next
          })
        }} />
        <span id={'kernel-label-' + field}>{label}</span>
      </Label>)}
    </FormSection>
  </FormDialog>
}
