'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Bot, ChevronRight, Cpu, Database, Layers3, LogOut, MonitorUp, Search, type LucideIcon } from 'lucide-react'
import { UiTextProvider } from '@solipaw/ui/ui-text'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel,
  SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar,
} from '@solipaw/ui/components/sidebar'
import { Button } from '@solipaw/ui/components/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@solipaw/ui/components/command'
import { SolipawLogo } from '@solipaw/ui/components/solipaw-logo'
import { Kbd } from '@solipaw/ui/components/kbd'
import { EditDialog, Notice } from './ops-ui'

type ConsoleLink = { href: string; label: string; Icon: LucideIcon }
const links: ConsoleLink[] = [
  { href: '/platform/directory', label: '账号与设备', Icon: Database },
  { href: '/platform/kernels', label: '浏览器内核', Icon: Layers3 },
  { href: '/platform/gpus', label: '指纹 GPU', Icon: Cpu },
  { href: '/platform/models', label: '模型管理', Icon: Bot },
  { href: '/platform/releases', label: '灰度发布', Icon: MonitorUp },
]

function ConsoleNavigation({ pathname }: { pathname: string }) {
  const { setOpenMobile } = useSidebar()
  return <>
    <SidebarHeader className="border-b border-sidebar-border">
      <SidebarMenu><SidebarMenuItem><SidebarMenuButton size="lg" className="h-10" tooltip="运营后台" render={<Link href="/" onNavigate={() => setOpenMobile(false)} />}>
        <SolipawLogo />
        <span className="flex items-center gap-2"><span className="text-base font-semibold">巧狸</span><span className="border-l pl-2 text-xs text-muted-foreground">运营后台</span></span>
      </SidebarMenuButton></SidebarMenuItem></SidebarMenu>
    </SidebarHeader>
    <SidebarContent>
      <SidebarGroup className="py-1">
        <SidebarGroupLabel className="text-muted-foreground">管理</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>{links.map(link => {
            const { href, label, Icon } = link
            const active = link.href === pathname
            return <SidebarMenuItem key={href}>
              <SidebarMenuButton isActive={active} tooltip={label}
                className="h-10 gap-2.5 rounded-lg data-active:bg-primary/10 data-active:font-semibold data-active:text-primary md:h-8"
                render={<Link href={href} onNavigate={() => setOpenMobile(false)} aria-current={active ? 'page' : undefined} />}>
                <Icon aria-hidden /><span>{label}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          })}</SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </SidebarContent>
  </>
}

function SectionSearch() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' || event.isComposing || event.defaultPrevented) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      event.preventDefault()
      setOpen(true)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  return <>
    <Button type="button" variant="outline" className="gap-2 text-muted-foreground sm:w-52 sm:justify-start"
      aria-label="搜索页面" aria-keyshortcuts="Control+K Meta+K" onClick={() => setOpen(true)}>
      <Search aria-hidden /><span className="hidden sm:inline">搜索页面</span>
      <Kbd className="ml-auto hidden sm:inline-flex">⌘ / Ctrl K</Kbd>
    </Button>
    <EditDialog open={open} onOpenChange={setOpen} title="搜索页面" size="sm">
      <Command label="搜索运营页面" className="h-auto min-h-0 p-2">
        <CommandInput placeholder="搜索账号、内核或发布" autoFocus />
        <CommandList>
          <CommandEmpty>未找到匹配的页面</CommandEmpty>
          <CommandGroup heading="管理">
            {links.map(({ href, label, Icon }) => <CommandItem key={href} value={label} keywords={[href]}
              onSelect={() => { setOpen(false); router.push(href) }}>
              <Icon aria-hidden />{label}
            </CommandItem>)}
          </CommandGroup>
        </CommandList>
      </Command>
    </EditDialog>
  </>
}

export function ConsoleShell({ name, children }: { name: string; children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState('')
  const location = links.find(link => link.href === pathname)
  async function logout() {
    setLeaving(true)
    setError('')
    try {
      const response = await fetch('/api/session', { method: 'DELETE' })
      if (!response.ok) throw new Error('暂时无法退出，请重试')
      router.replace('/login')
      router.refresh()
    } catch { setError('暂时无法退出，请重试') }
    finally { setLeaving(false) }
  }
  return <UiTextProvider translate={source => source}>
    <SidebarProvider style={{ '--sidebar-width': '14rem' } as React.CSSProperties}>
      <a href="#ops-main" className="sr-only z-[60] rounded bg-background p-2 focus:not-sr-only focus:absolute">跳到主要内容</a>
      <Sidebar collapsible="icon">
        <ConsoleNavigation pathname={pathname} />
        <SidebarFooter className="border-t border-sidebar-border">
          <div className="flex items-center gap-2 p-1 group-data-[collapsible=icon]:p-0">
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary font-medium text-primary group-data-[collapsible=icon]:hidden">{name.slice(0, 1)}</span>
            <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
              <p className="truncate text-sm font-medium" title={name}>{name}</p>
              <p className="text-xs text-muted-foreground">管理员</p>
            </div>
            <Button variant="ghost" size="icon" aria-label="退出登录" title="退出登录" onClick={logout} disabled={leaving}><LogOut aria-hidden /></Button>
          </div>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0 bg-muted/40">
        <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <div className="flex min-h-14 items-center justify-between gap-2 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <SidebarTrigger aria-label="切换运营菜单" />
              <span className="hidden text-muted-foreground sm:inline">运营后台</span>
              <ChevronRight className="hidden size-3.5 text-muted-foreground sm:block" aria-hidden />
              <span className="truncate font-medium">{location?.label}</span>
            </div>
            <SectionSearch />
          </div>
        </header>
        <div className="mx-auto w-full max-w-[1500px] min-w-0 space-y-5 p-4 outline-none sm:p-6 2xl:p-8" id="ops-main" tabIndex={-1}>
          <Notice error>{error}</Notice>{children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  </UiTextProvider>
}
