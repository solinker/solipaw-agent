import type { ReactNode } from 'react'
import { cn } from '@solipaw/ui/lib/utils'

type Tone = 'muted' | 'primary' | 'success' | 'warning' | 'destructive'

const toneClasses: Record<Tone, string> = {
  muted: 'bg-muted text-muted-foreground',
  primary: 'border border-primary/25 bg-primary/10 text-primary',
  success: 'border border-success/25 bg-success/10 text-success',
  warning: 'border border-warning/30 bg-warning/10 text-warning',
  destructive: 'border border-destructive/25 bg-destructive/10 text-destructive',
}

/** 页头或摘要栏里的轻量胶囊（总数、运行中、待升级等）。 */
export function StatusPill({
  tone = 'muted',
  dot,
  pulse,
  className,
  children,
}: {
  tone?: Tone
  dot?: string | undefined
  pulse?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium tabular-nums whitespace-nowrap',
        toneClasses[tone],
        className
      )}
    >
      {dot ? (
        <span
          aria-hidden="true"
          className={cn('size-1.5 shrink-0 rounded-full', pulse && 'animate-pulse', dot.startsWith('#') ? undefined : dot)}
          style={dot.startsWith('#') ? { backgroundColor: dot } : undefined}
        />
      ) : null}
      {children}
    </span>
  )
}
