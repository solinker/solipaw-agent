import { Blocks, Fingerprint, Network, Plus, Puzzle, Workflow } from 'lucide-react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import type { ReactNode } from 'react'
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@solipaw/ui/components/sidebar'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'
import { useChats } from '@/chat/provider'
import { ChatSidebarGroups } from '@/chat/sidebar-groups'

const sections = [
  { href: '/fingerprints', label: '配置管理', icon: Fingerprint },
  { href: '/proxies', label: '代理配置', icon: Network },
  { href: '/extensions', label: '扩展中心', icon: Puzzle },
  { href: '/plugins', label: 'Agent 插件', icon: Blocks },
  { href: '/workflows', label: '工作流', icon: Workflow },
] as const

export function WorkbenchSidebar({ headerClassName, footer }: { headerClassName?: string; footer: ReactNode }) {
  const { t } = useLocale()
  const { pathname } = useLocation()
  const [search] = useSearchParams()
  const { groups } = useChats()
  const { isMobile, setOpenMobile } = useSidebar()
  const requestedGroup = pathname === '/chat' ? search.get('group') : null
  const activeGroup = groups.find((group) => group.id === requestedGroup)?.id ?? null
  const newChatActive = pathname === '/chat' && activeGroup === null
  const closeMobile = () => { if (isMobile) setOpenMobile(false) }
  return (
    <Sidebar id="workbench-sidebar" collapsible={isMobile ? 'offcanvas' : 'none'} className="h-full w-full">
      <SidebarHeader className={cn('px-4 pt-2 pb-1', headerClassName)}>
        <SidebarMenu className="gap-0.5">
          <SidebarMenuItem>
            <SidebarMenuButton
              className="group/new-chat font-medium"
              isActive={newChatActive}
              aria-current={newChatActive ? 'page' : undefined}
              render={<Link to="/chat" onClick={closeMobile} />}
            >
              <span aria-hidden="true" className="bg-primary text-primary-foreground group-hover/new-chat:bg-primary-hover -mx-0.5 flex size-5 shrink-0 items-center justify-center rounded-full transition-colors">
                <Plus className="size-3.5" strokeWidth={2.5} />
              </span>
              <span>{t('新建对话')}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {sections.map(({ href, label, icon: Icon }) => (
            <SidebarMenuItem key={href}>
              <SidebarMenuButton isActive={pathname === href || pathname.startsWith(href + '/')} aria-current={pathname === href ? 'page' : undefined} render={<Link to={href} onClick={closeMobile} />}>
                <Icon aria-hidden="true" />
                <span>{t(label)}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="px-2">
        <ChatSidebarGroups pathname={pathname} activeGroup={activeGroup} onNavigate={closeMobile} />
      </SidebarContent>
      <SidebarFooter>{footer}</SidebarFooter>
    </Sidebar>
  )
}
