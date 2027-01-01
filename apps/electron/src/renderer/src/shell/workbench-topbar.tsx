import type { ReactNode } from 'react'
import { cn } from '@solipaw/ui/lib/utils'
import { SolipawLogo } from '@solipaw/ui/components/solipaw-logo'
import { useDesktop } from '@/providers/desktop-provider'

/**
 * Windows / Linux 外壳的顶栏外框（macOS 没有顶栏，见 `mac-shell.tsx`），工作台与设置页共用：侧栏色、桌面端
 * 整条可拖动窗口；左段在 `wide` 时与侧栏同宽（256px），放产品标志（宽时带名称）和 `controls`；不宽时左段收窄，后面一条
 * 竖线。`children` 是面包屑等。右端留给系统窗口按钮（titleBarOverlay，底色就是侧栏色），所以顶栏用侧栏色、内容面在它下面。
 *
 * 外壳把顶栏排在内容之后，靠 `order-first` 画在纵向 flex 容器的最上面：窗口拖拽区按文档顺序计算、不受 overflow 裁剪，
 * 侧栏滚到上面看不见的按钮仍会以 no-drag 矩形挖掉排在它们之前的拖拽区，顶栏空白处就时而拖不动。排在最后，
 * 顶栏的拖拽区覆盖掉它们，只有顶栏自己的按钮挖掉自己那一块。
 */
export function TopBarFrame({ wide, controls, children }: { wide: boolean; controls: ReactNode; children: ReactNode }) {
  const { bridge, shell } = useDesktop()
  return (
    <div
      className={cn('workbench-topbar bg-sidebar text-sidebar-foreground relative order-first flex shrink-0 items-center', bridge && 'desktop-drag-region')}
      data-platform={shell?.platform ?? 'web'}
      data-fullscreen={shell?.fullscreen ? 'true' : 'false'}
    >
      <div className={cn('flex h-full shrink-0 items-center gap-0.5', wide ? 'w-64 pr-2' : 'pr-1')}>
        <span className="flex shrink-0 items-center gap-2 pr-1.5 pl-3.5">
          <SolipawLogo variant="compact" className="size-5" />
          {wide && <span className="font-display text-sm font-semibold tracking-[-0.01em]">{bridge.productShortName}</span>}
        </span>
        {controls}
      </div>
      {!wide && <span aria-hidden="true" className="bg-border mx-2 h-4 w-px shrink-0" />}
      {children}
    </div>
  )
}
