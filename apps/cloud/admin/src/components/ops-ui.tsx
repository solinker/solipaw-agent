'use client'

import type { ReactNode } from 'react'
import { AlertCircle, CheckCircle2 } from 'lucide-react'
import { cn } from '@solipaw/ui/lib/utils'
import { Alert, AlertDescription } from '@solipaw/ui/components/alert'
import { Button } from '@solipaw/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter,
} from '@solipaw/ui/components/alert-dialog'

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return <header className="flex flex-wrap items-center justify-between gap-3">
    <div className="min-w-0 flex-1 basis-72 space-y-1.5">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {description && <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </header>
}

export function Notice({ children, error = false }: { children?: ReactNode; error?: boolean }) {
  if (!children) return null
  return <Alert className={error ? 'border-destructive/25 bg-destructive/5' : 'border-success/25 bg-success/5 text-success'} variant={error ? 'destructive' : 'default'} role={error ? 'alert' : 'status'}>
    {error ? <AlertCircle aria-hidden /> : <CheckCircle2 aria-hidden />}
    <AlertDescription className="text-inherit [overflow-wrap:anywhere]">{children}</AlertDescription>
  </Alert>
}

/** Width follows the content: `sm` for a few fields, `md` for ordinary forms, `lg` for long forms, `xl` for tables and split views. */
const dialogWidths = {
  sm: 'sm:max-w-lg',
  md: 'sm:max-w-2xl',
  lg: 'sm:max-w-4xl',
  xl: 'sm:max-w-6xl',
} as const
export type DialogSize = keyof typeof dialogWidths

/**
 * The console edits and inspects records in a centered dialog. The header and the footer stay in place while
 * `DialogBody` scrolls, so long forms keep their actions in view.
 */
export function EditDialog({ title, description, open, onOpenChange, size = 'md', children }: {
  title: string; description?: ReactNode; open: boolean; onOpenChange: (open: boolean) => void
  size?: DialogSize; children: ReactNode
}) {
  return <Dialog open={open} onOpenChange={value => onOpenChange(value)}>
    <DialogContent className={cn('flex max-h-[calc(100svh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-h-[calc(100svh-4rem)]',
      dialogWidths[size])}>
      <DialogHeader className="shrink-0 gap-1 border-b px-5 py-4 pr-14 sm:px-6">
        <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
      </DialogHeader>
      {children}
    </DialogContent>
  </Dialog>
}

export function DialogBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6', className)}>{children}</div>
}

export function DialogActions({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('flex shrink-0 flex-wrap items-center justify-end gap-2 border-t bg-muted/40 px-5 py-3 sm:px-6', className)}>
    {children}
  </div>
}

const sectionColumns = {
  1: '',
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-2 lg:grid-cols-3',
  4: 'sm:grid-cols-2 lg:grid-cols-4',
} as const

/** A titled group of form fields laid out on a responsive grid. Use `col-span-full` for wide fields. */
export function FormSection({ title, description, columns = 2, actions, className, children }: {
  title?: string; description?: ReactNode; columns?: keyof typeof sectionColumns; actions?: ReactNode
  className?: string; children: ReactNode
}) {
  return <section className={cn('min-w-0 space-y-4', className)}>
    {(title || actions) && <div className="flex flex-wrap items-end justify-between gap-2 border-b pb-2">
      <div className="space-y-0.5">
        {title && <h3 className="text-sm font-semibold">{title}</h3>}
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {actions}
    </div>}
    <div className={cn('grid min-w-0 gap-4', sectionColumns[columns])}>{children}</div>
  </section>
}

/** Read-only facts: label above value, several per row on wide dialogs. */
export function Facts({ rows, columns = 3, className }: {
  rows: Array<[string, ReactNode]>; columns?: 2 | 3 | 4; className?: string
}) {
  return <dl className={cn('grid gap-x-6 gap-y-4 text-sm', sectionColumns[columns], className)}>
    {rows.map(([key, value]) => <div key={key} className="min-w-0 space-y-0.5">
      <dt className="text-xs text-muted-foreground">{key}</dt>
      <dd className="break-all tabular-nums">{value ?? '—'}</dd>
    </div>)}
  </dl>
}

export function ConfirmDialog({ title, description, open, onOpenChange, onConfirm, confirmLabel = '确认',
  busy = false, destructive = false }: {
  title: string; description: string; open: boolean; onOpenChange: (open: boolean) => void
  onConfirm: () => void; confirmLabel?: string; busy?: boolean; destructive?: boolean
}) {
  return <AlertDialog open={open} onOpenChange={value => { if (!busy) onOpenChange(value) }}>
    <AlertDialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto [overflow-wrap:anywhere]">
      <AlertDialogHeader><AlertDialogTitle>{title}</AlertDialogTitle><AlertDialogDescription>{description}</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>取消</Button>
        <Button type="button" variant={destructive ? 'destructive' : 'default'} disabled={busy} onClick={onConfirm}>{busy ? '处理中…' : confirmLabel}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}
