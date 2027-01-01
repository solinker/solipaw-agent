import { Suspense, type CSSProperties, type ReactNode } from 'react'
import { useSidebar } from '@solipaw/ui/components/sidebar'
import { cn } from '@solipaw/ui/lib/utils'
import { useWindowChrome } from '@/providers/desktop-provider'
import { SidebarAccountRow } from './account-menu'
import { WorkbenchSidebar } from './workbench-sidebar'
import { WorkbenchWindowControls } from './workbench-window-controls'
import { SettingsFrame } from '@/settings/components/settings-frame'

/** 红绿灯占的宽度（含右侧间隙）；全屏时没有红绿灯，按钮从 16px 起。 */
const TRAFFIC_LIGHTS_WIDTH = 86
const FULLSCREEN_LEFT = 16
const COLLAPSED_CONTROLS_WIDTH = 88

function useControlsLeft() {
  const { trafficLights } = useWindowChrome()
  return trafficLights ? TRAFFIC_LIGHTS_WIDTH : FULLSCREEN_LEFT
}

/**
 * 可拖动窗口的底层（垫在内容下面，不拦点击）：窗口上沿 8px，加上左侧 `sideWidth` 宽、52px 高的一块（侧栏上方；
 * `null` 是整条宽）。排在内容之前：按钮的 no-drag 只能挖掉文档顺序在它之前的拖拽区。
 */
function MacDragStrips({ sideWidth = null }: { sideWidth?: number | null }) {
  return (
    <>
      <div aria-hidden="true" className="desktop-drag-region absolute inset-x-0 top-0 -z-10 h-2" />
      <div aria-hidden="true" className="desktop-drag-region absolute top-0 left-0 -z-10 h-13"
        style={sideWidth === null ? { right: 0 } : { width: sideWidth }} />
    </>
  )
}

function MacToolbar() {
  return <div data-mac-toolbar className="desktop-drag-region flex h-11 shrink-0 items-center justify-end gap-1 pr-2" />
}

/** 浮在红绿灯右边的按钮。排在内容之后，工具行的拖拽区挖不掉它们的 no-drag。 */
function MacControls() {
  const left = useControlsLeft()
  return (
    <div data-mac-controls className="absolute top-0 z-20 flex h-13 items-center gap-0.5 pt-2" style={{ left }}>
      <WorkbenchWindowControls className="flex items-center gap-0.5" />
    </div>
  )
}

export function MacWorkbenchLayout({ children }: { children: ReactNode }) {
  const { open, isMobile } = useSidebar()
  const left = useControlsLeft()
  const expanded = open && !isMobile
  const hidden = !open && !isMobile
  // 收起或窄屏时按钮压在工具行左端：工具行从按钮右边 12px 起（卡片收起时离窗口左边 8px，窄屏贴边）。
  const inset = expanded ? undefined : left + COLLAPSED_CONTROLS_WIDTH - (isMobile ? 0 : 8) + 12
  return (
    <>
      <MacDragStrips sideWidth={expanded ? 256 : null} />
      <div className="flex min-h-0 flex-1">
        {/* 窄屏时 Sidebar 自己渲染成抽屉（portal），这一层不占位置。收起时宽 0 并 inert。 */}
        <div inert={hidden} className={cn('h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-linear max-md:contents motion-reduce:transition-none',
          hidden ? 'w-0' : 'w-64')}>
          <div className="h-full w-64 max-md:contents">
            <Suspense>
              <WorkbenchSidebar headerClassName="pt-14" footer={<SidebarAccountRow updateDot />} />
            </Suspense>
          </div>
        </div>
        {/* 内容卡片上、右、下留 8px，收起侧栏时左边也留 8px；顶部是工具行。 */}
        <main
          data-workspace-surface
          data-mac-surface
          style={inset === undefined ? undefined : ({ '--mac-toolbar-inset': `${inset}px` } as CSSProperties)}
          className={cn('bg-background mt-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:mr-2 md:mb-2 md:rounded-xl md:border', hidden && 'md:ml-2')}
        >
          <MacToolbar />
          <div className="min-h-0 flex-1">{children}</div>
        </main>
      </div>
      <MacControls />
    </>
  )
}

/** macOS 设置页：没有顶栏、面包屑和后退前进；卡片顶部同样是一行可拖动的留白，当前分区看左侧导航。 */
export function MacSettingsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <MacDragStrips sideWidth={256} />
      <div data-mac-surface className="contents">
        <SettingsFrame navClassName="pt-14 md:pt-14" surfaceClassName="md:mt-2"
          surfaceTop={<MacToolbar />}>{children}</SettingsFrame>
      </div>
    </>
  )
}
