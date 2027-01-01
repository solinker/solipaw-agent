import { PuzzleIcon } from 'lucide-react'
import { cn } from '@solipaw/ui/lib/utils'

/** 扩展图标：浅底描边的圆角框，没有图标时是拼图。列表里用 `sm`，详情标题栏用 `lg`。 */
export function ExtensionIcon({ icon, size = 'sm' }: { icon?: string | undefined; size?: 'sm' | 'lg' }) {
  const large = size === 'lg'
  return (
    <span className={cn('bg-muted/50 flex shrink-0 items-center justify-center border', large ? 'size-10 rounded-xl' : 'size-8 rounded-lg')}>
      {icon
        ? <img src={icon} alt="" className={cn('rounded-xs', large ? 'size-6' : 'size-5')} />
        : <PuzzleIcon aria-hidden className={cn('text-muted-foreground', large ? 'size-5' : 'size-4')} />}
    </span>
  )
}
