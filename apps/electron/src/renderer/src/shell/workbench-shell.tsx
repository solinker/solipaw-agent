import type { ReactNode } from 'react'
import { SidebarProvider } from '@solipaw/ui/components/sidebar'
import { cn } from '@solipaw/ui/lib/utils'
import { useDesktop, useWindowChrome } from '@/providers/desktop-provider'
import { ChatProvider } from '@/chat/provider'
import { DesktopWorkbenchLayout } from './desktop-shell'
import { MacWorkbenchLayout } from './mac-shell'

export function WorkbenchShell({ children }: { children: ReactNode }) {
  const { ready } = useDesktop()
  const { mac } = useWindowChrome()
  const Layout = mac ? MacWorkbenchLayout : DesktopWorkbenchLayout
  return (
    <div className={cn('relative flex h-full min-h-0 flex-col', !ready && 'invisible')}>
      <SidebarProvider className="bg-sidebar min-h-0 flex-1 flex-col" keyboardShortcutEnabled={false}>
        <ChatProvider>
          <Layout>{children}</Layout>
        </ChatProvider>
      </SidebarProvider>
    </div>
  )
}
