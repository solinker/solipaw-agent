import { cn } from '@solipaw/ui/lib/utils'

const mediaTones = {
  default: 'bg-primary/10 text-primary ring-primary/15',
  success: 'bg-success/10 text-success ring-success/20',
  destructive: 'bg-destructive/10 text-destructive ring-destructive/20',
} as const

/** Single-column account panel: optional state icon, heading, short description and content. */
export function AuthPanel({
  titleId,
  title,
  description,
  descriptionRole,
  media,
  tone = 'default',
  footer,
  reserveTrailingAction = false,
  className,
  children,
}: {
  titleId: string
  title: React.ReactNode
  description?: React.ReactNode
  /** Announce the description when it reflects a changing account state. */
  descriptionRole?: 'status'
  media?: React.ReactNode
  tone?: keyof typeof mediaTones
  footer?: React.ReactNode
  /** Keep narrow viewports clear for actions outside the form column. */
  reserveTrailingAction?: boolean
  className?: string
  children?: React.ReactNode
}) {
  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        'animate-in fade-in-0 slide-in-from-bottom-1 animation-duration-300 border-border/80 dark:bg-card dark:border-border mx-auto w-full max-w-[440px] rounded-2xl border bg-white/85 p-6 shadow-[0_12px_36px_-16px_rgba(20,20,19,0.08)] backdrop-blur-xs sm:p-7 dark:shadow-none',
        reserveTrailingAction && 'max-w-[min(440px,calc(100vw-4.5rem))]',
        className
      )}
    >
      <div className={description ? 'mb-6' : 'mb-5'}>
        {media && (
          <div
            aria-hidden="true"
            className={cn(
              "mb-6 flex size-12 items-center justify-center rounded-2xl ring-1 [&_svg:not([class*='size-'])]:size-5",
              mediaTones[tone]
            )}
          >
            {media}
          </div>
        )}
        <h1
          id={titleId}
          className="font-display text-[28px] leading-tight font-semibold tracking-[-0.02em] text-balance sm:text-3xl"
        >
          {title}
        </h1>
        {description && (
          <div
            role={descriptionRole}
            className="text-muted-foreground mt-2.5 text-sm leading-6 text-pretty"
          >
            {description}
          </div>
        )}
      </div>
      {children}
      {footer && (
        <div className="border-border/60 text-muted-foreground mt-6 flex flex-wrap items-center justify-center gap-x-1 border-t pt-4 text-sm">
          {footer}
        </div>
      )}
    </section>
  )
}

