'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@solipaw/ui/components/button'
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@solipaw/ui/components/alert-dialog'
import { Notice } from './ops-ui'
import { errorMessage } from './catalog-ui'
import { OpsError, ops } from '@/lib/ops'

type CatalogDeletionEligibility = { allowed: true } | { allowed: false; reason: string }

type RecordProps = {
  resource: 'browser-kernels' | 'fingerprint-gpus'
  id: string | number
  label: string
  onDeleted: () => void
}

export function DeleteRecordDialog({ resource, id, label, open, onOpenChange, onDeleted }: RecordProps & {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const path = 'admin/catalog/' + resource + '/' + encodeURIComponent(id)
  const pending = useRef(false)
  return <AlertDialog open={open} onOpenChange={value => {
    if (!pending.current) onOpenChange(value)
  }}>
    {open && <DeleteContent key={path} path={path} label={label} pending={pending}
      close={() => onOpenChange(false)} onDeleted={onDeleted} />}
  </AlertDialog>
}

function DeleteContent({ path, label, close, onDeleted, pending }: {
  path: string; label: string; close: () => void; onDeleted: () => void
  pending: { current: boolean }
}) {
  const [eligibility, setEligibility] = useState<CatalogDeletionEligibility>()
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  const [busy, setBusy] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    void ops<CatalogDeletionEligibility>(path, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setEligibility(result)
    }).catch(cause => {
      if (!controller.signal.aborted) setError(errorMessage(cause))
    })
    return () => controller.abort()
  }, [path, revision])

  async function remove() {
    if (pending.current || !eligibility?.allowed) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await ops(path, { method: 'DELETE' })
      close()
      onDeleted()
    } catch (cause) {
      if (cause instanceof OpsError && cause.status === 409) setEligibility({ allowed: false, reason: cause.message })
      else setError(errorMessage(cause))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <AlertDialogContent initialFocus={cancel}>
    <AlertDialogHeader>
      <AlertDialogTitle className="break-all">删除「{label}」？</AlertDialogTitle>
      <AlertDialogDescription>{eligibility?.allowed
        ? '删除后无法恢复。'
        : '后台会检查此记录的状态和关联数据。'}</AlertDialogDescription>
    </AlertDialogHeader>
    {eligibility && !eligibility.allowed && <Notice error>{eligibility.reason}</Notice>}
    <Notice error>{error}</Notice>
    {!eligibility && !error && <p role="status" className="text-sm text-muted-foreground">正在检查…</p>}
    <AlertDialogFooter>
      <Button ref={cancel} type="button" variant="outline" aria-disabled={busy} onClick={() => { if (!pending.current) close() }}>
        {eligibility?.allowed ? '取消' : '关闭'}
      </Button>
      {!eligibility && error && <Button type="button" onClick={() => { setError(''); retry(value => value + 1) }}>重试</Button>}
      {eligibility?.allowed && <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}>
        {busy ? '正在删除…' : '确认删除'}
      </Button>}
    </AlertDialogFooter>
  </AlertDialogContent>
}

export function DeleteRecordButton({ disabled, ...props }: RecordProps & { disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return <>
    <Button ref={button} type="button" size="sm" variant="ghost" className="text-destructive"
      aria-label={'删除 ' + props.label} disabled={disabled} onClick={() => setOpen(true)}>删除</Button>
    <DeleteRecordDialog {...props} open={open} onOpenChange={value => {
      setOpen(value)
      if (!value) button.current?.focus()
    }} />
  </>
}
