import { SolipawLogo } from '@solipaw/ui/components/solipaw-logo'
import { BRAND_NAME } from '@/lib/brand'
import { cn } from '@solipaw/ui/lib/utils'

export function SolipawLockup({ compact = false }: { compact?: boolean }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center', compact ? 'gap-1' : 'gap-1.5')}>
      {compact ? <SolipawLogo variant="compact" className="size-6" /> : <SolipawLogo />}
      <img
        src="/brand/solipaw/wordmark.svg"
        width={compact ? 66 : 94}
        height={compact ? 14 : 20}
        draggable={false}
        alt=""
      />
      <span className="sr-only">{BRAND_NAME}</span>
    </span>
  )
}
