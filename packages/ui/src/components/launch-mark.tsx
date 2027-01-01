import { solipawMark } from '../lib/solipaw-mark'
import { cn } from '../lib/utils'

/** 内联轮廓在首帧就能读取主题，桌面启动小窗无需加载网络资源。 */
export function LaunchMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      data-slot="launch-mark"
      viewBox={solipawMark.viewBox}
      className={cn('size-18 shrink-0 overflow-visible', className)}
      fill="var(--launch-ink)"
    >
      <path d={solipawMark.body} />
      <path d={solipawMark.band} className="launch-band" />
      <path d={solipawMark.tip} className="launch-tip" fill="var(--launch-accent)" />
    </svg>
  )
}

export function LaunchIndicator() {
  return (
    <div aria-hidden="true" className="launch-indicator flex flex-col items-center gap-4">
      <LaunchMark />
      <span className="launch-trail" />
    </div>
  )
}
