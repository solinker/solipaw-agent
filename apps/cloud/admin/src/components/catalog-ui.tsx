'use client'

import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { Label } from '@solipaw/ui/components/label'
import { ConfirmDialog, DialogActions, DialogBody, EditDialog, Notice, type DialogSize } from '@/components/ops-ui'
import { isDraftShortcut } from '@/lib/quick-entry'
import { ops, type PageResult } from '@/lib/ops'

export function useCatalog<T>(path: string | null, generation = 0) {
  const [result, setResult] = useState<{ path: string; data?: T; error?: string; revision: number; generation: number }>()
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    void ops<T>(path, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) setResult({ path, data, revision, generation }) },
      cause => { if (!controller.signal.aborted) setResult({ path, error: errorMessage(cause), revision, generation }) },
    )
    return () => controller.abort()
  }, [path, revision, generation])
  const ready = path !== null && result?.path === path && result.revision === revision && result.generation === generation
  return {
    data: ready ? result.data : undefined,
    error: ready ? result.error : undefined,
    loading: !!path && !ready,
    reload: () => setRevision(value => value + 1),
  }
}

export function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : '操作未完成，请重试。'
}

export function CatalogFeedback({ loading, error, reload }: {
  loading?: boolean; error?: string; reload: () => void
}) {
  if (loading) return <p role="status" className="p-6 text-sm text-muted-foreground">正在读取…</p>
  if (!error) return null
  return <div className="space-y-3 p-4"><Notice error>{error}</Notice><Button variant="outline" type="button" onClick={reload}>重试</Button></div>
}

export function CatalogPagination({ data, onPageChange }: {
  data: PageResult<unknown>; onPageChange: (page: number) => void
}) {
  return <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs text-muted-foreground" aria-label="分页">
    <span>共 {data.totalDocs} 条 · 第 {data.page} / {Math.max(data.totalPages, 1)} 页</span>
    <div className="flex gap-2">
      <Button type="button" size="icon-sm" variant="outline" disabled={!data.hasPrevPage} aria-label="上一页" onClick={() => onPageChange(data.page - 1)}><ChevronLeft /></Button>
      <Button type="button" size="icon-sm" variant="outline" disabled={!data.hasNextPage} aria-label="下一页" onClick={() => onPageChange(data.page + 1)}><ChevronRight /></Button>
    </div>
  </div>
}

export function Labeled({ label, htmlFor, description, className, children }: {
  label: string; htmlFor: string; description?: string; className?: string; children: ReactNode
}) {
  return <div className={'grid min-w-0 content-start gap-2' + (className ? ' ' + className : '')}>
    <Label htmlFor={htmlFor}>{label}</Label>
    {children}
    {description && <p className="text-xs text-muted-foreground" id={htmlFor + '-description'}>{description}</p>}
  </div>
}

type SaveReview = { title: string; description: string }

/** A form in a dialog: asks before discarding edits, optionally confirms before saving, and closes after a save. */
export function FormDialog({ title, description, confirmLabel, onSave, onClose, children, beforeSave, dirtyInputs,
  readOnly = false, submitDisabled = false, draftShortcut = false, size = 'md' }: {
  title: string; description: string; confirmLabel: string
  onSave: (form: FormData) => Promise<void>; onClose: () => void; children: ReactNode
  beforeSave?: SaveReview | ((form: FormData) => SaveReview | null); dirtyInputs?: string; draftShortcut?: boolean
  readOnly?: boolean; submitDisabled?: boolean; size?: DialogSize
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dirty, setDirty] = useState(false)
  const [initialInputs] = useState(dirtyInputs)
  const [discard, setDiscard] = useState(false)
  const [submission, setSubmission] = useState<{ form: FormData; review: SaveReview } | null>(null)
  function requestClose() {
    if (busy) return
    if (dirty || initialInputs !== dirtyInputs) setDiscard(true)
    else onClose()
  }
  async function save(form: FormData) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await onSave(form); onClose() }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false); setSubmission(null) }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (readOnly || submitDisabled || busy) return
    const form = new FormData(event.currentTarget)
    const review = typeof beforeSave === 'function' ? beforeSave(form) : beforeSave
    if (review) setSubmission({ form, review })
    else void save(form)
  }
  return <EditDialog title={title} description={description} size={size} open onOpenChange={open => { if (!open) requestClose() }}>
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit} onChange={() => setDirty(true)} aria-busy={busy}
      onKeyDown={event => {
        if (!draftShortcut || readOnly || !isDraftShortcut(event)) return
        event.preventDefault()
        if (!event.repeat && !busy && !discard && !submission) event.currentTarget.requestSubmit()
      }}>
      <DialogBody>
        <Notice error>{error}</Notice>
        <fieldset className="grid min-w-0 gap-6" disabled={busy || readOnly}>{children}</fieldset>
      </DialogBody>
      <DialogActions>
        <Button type="button" variant="outline" disabled={busy} onClick={requestClose}>{readOnly ? '关闭' : '取消'}</Button>
        {!readOnly && <Button type="submit" disabled={busy || submitDisabled} aria-keyshortcuts={draftShortcut ? 'Control+S Meta+S' : undefined}>{busy ? '正在保存…' : confirmLabel}</Button>}
      </DialogActions>
    </form>
    <ConfirmDialog title="放弃修改？" description="当前表单中的修改尚未保存。" open={discard} onOpenChange={setDiscard}
      onConfirm={onClose} confirmLabel="放弃修改" destructive />
    {submission && <ConfirmDialog {...submission.review} open
      onOpenChange={open => { if (!open) setSubmission(null) }} onConfirm={() => void save(submission.form)}
      confirmLabel={confirmLabel} busy={busy} />}
  </EditDialog>
}

export function formText(form: FormData, key: string) {
  return String(form.get(key) ?? '').trim()
}
