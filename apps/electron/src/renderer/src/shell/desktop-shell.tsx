import { Suspense, type ReactNode } from 'react'
import { useSidebar } from '@solipaw/ui/components/sidebar'
import { cn } from '@solipaw/ui/lib/utils'
import { useDesktop } from '@/providers/desktop-provider'
import { UpdateChip } from '@/providers/desktop-update'
import { SidebarAccountRow } from './account-menu'
import { TopBarFrame } from './workbench-topbar'
import { WorkbenchSidebar } from './workbench-sidebar'
import { WorkbenchWindowControls } from './workbench-window-controls'
import { SettingsFrame } from '@/settings/components/settings-frame'

export function DesktopWorkbenchLayout({ children }: { children: ReactNode }) {
  const { open, isMobile } = useSidebar()
  const hidden = !open && !isMobile
  return (
    <>
      <div className="flex min-h-0 flex-1">
        {/* 窄屏时 Sidebar 自己渲染成抽屉（portal），这一层不占位置。收起时宽 8px（即与内容面之间的间距）并 inert；间距与侧栏一起过渡，不单独跳变。 */}
        <div inert={hidden} className={cn('h-full shrink-0 overflow-hidden transition-[width] duration-150 ease-out max-md:contents motion-reduce:transition-none',
          hidden ? 'w-2' : 'w-64')}>
          <div className="h-full w-64 max-md:contents">
            <Suspense><WorkbenchSidebar footer={<SidebarAccountRow />} /></Suspense>
          </div>
        </div>
        <main
          data-workspace-surface
          className={cn('bg-background flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:mr-2 md:mb-2 md:rounded-xl md:border')}
        >
          <div className="min-h-0 flex-1">{children}</div>
        </main>
      </div>
      {/* 顶栏排在内容之后（视觉上靠 `order-first` 仍在最上面，见 `TopBarFrame`）。 */}
      <DesktopTopBar />
    </>
  )
}

function DesktopTopBar() {
  const { bridge } = useDesktop()
  return (
    <TopBarFrame wide controls={
      <WorkbenchWindowControls className="flex items-center gap-0.5" history={Boolean(bridge)} />
    }>
      <div className="min-w-0 flex-1" />
      <div className="flex shrink-0 items-center gap-1 pr-2 pl-2"><UpdateChip /></div>
    </TopBarFrame>
  )
}

/** Windows / Linux 的设置页：同一个顶栏外框，左段只有标志（返回工作台在设置导航里），没有面包屑。 */
export function DesktopSettingsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SettingsFrame navClassName="pt-1 md:pt-1">{children}</SettingsFrame>
      {/* 顶栏排在内容之后（视觉上靠 `order-first` 仍在最上面，见 `TopBarFrame`）。 */}
      <TopBarFrame wide controls={null}>
        <div className="min-w-0 flex-1" />
      </TopBarFrame>
    </>
  )
}
