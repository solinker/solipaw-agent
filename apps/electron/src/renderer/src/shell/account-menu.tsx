import { Check, ChevronsUpDown, Cloud, HardDrive, LogIn, LogOut, Palette, Settings2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useState } from 'react'
import { Avatar, AvatarFallback } from '@solipaw/ui/components/avatar'
import { Button, buttonVariants } from '@solipaw/ui/components/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@solipaw/ui/components/popover'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@solipaw/ui/components/sidebar'
import { useFormErrorToast } from '@/hooks/use-error-toast'
import { useLocale } from '@/i18n/locale-provider'
import { useAccount } from '@/providers/account-provider'
import { useDesktop } from '@/providers/desktop-provider'
import { UpdateMenuItem, updatePending, useUpdateDetails } from '@/providers/desktop-update'

const itemClass = 'h-9 w-full justify-start gap-2'
const linkClass = buttonVariants({ variant: 'ghost', className: itemClass })
const spaces = [
  { id: 'local', label: '本地工作空间', Icon: HardDrive },
  { id: 'cloud', label: '云端工作空间', Icon: Cloud },
] as const

export function SidebarAccountRow({ updateDot = false }: { updateDot?: boolean }) {
  const { t } = useLocale()
  const { shell } = useDesktop()
  const { account, status, location, selectLocation, signOut } = useAccount()
  const { isMobile, setOpenMobile } = useSidebar()
  const openUpdate = useUpdateDetails()
  const report = useFormErrorToast()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const signedIn = status === 'signedIn'
  const name = account?.name || account?.email || t(location === 'cloud' ? '云端工作空间' : '本地工作空间')
  const close = () => { setOpen(false); setOpenMobile(false) }
  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
      close()
    } catch (cause) {
      report(cause instanceof Error ? cause.message : '本机服务暂时不可用')
    } finally {
      setBusy(false)
    }
  }
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={<SidebarMenuButton size="lg" className="aria-expanded:bg-sidebar-accent" aria-label={t('账户菜单')} />}>
            <span className="relative">
              <Avatar className="size-8">
                <AvatarFallback>{account ? Array.from(name)[0]?.toLocaleUpperCase() : <HardDrive className="size-4" />}</AvatarFallback>
              </Avatar>
              {updateDot && updatePending(shell?.update) && <span className="bg-primary absolute top-0 right-0 size-2 rounded-full" />}
            </span>
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {signedIn && (location === 'local' ? <HardDrive aria-label={t('本地工作空间')} /> : <Cloud aria-label={t('云端工作空间')} />)}
            <ChevronsUpDown aria-hidden="true" />
          </PopoverTrigger>
          <PopoverContent side={isMobile ? 'top' : 'right'} align="end" className="w-64 gap-1 p-2">
            <PopoverTitle className="truncate px-2 py-1">{account?.email ?? name}</PopoverTitle>
            {signedIn && spaces.map(({ id, Icon, label }) => (
              <Button key={id} variant="ghost" className={itemClass} disabled={busy} aria-pressed={location === id}
                onClick={() => location === id ? close() : void run(() => selectLocation(id))}>
                <Icon />{t(label)}{location === id && <Check className="ml-auto" />}
              </Button>
            ))}
            <Link to="/settings" onClick={close} className={linkClass}><Settings2 />{t('设置')}</Link>
            <Link to="/settings/appearance" onClick={close} className={linkClass}><Palette />{t('外观')}</Link>
            <UpdateMenuItem className={itemClass} onOpenDetails={() => { close(); openUpdate() }} />
            {signedIn ? (
              <Button variant="ghost" className={itemClass} disabled={busy} onClick={() => void run(signOut)}>
                <LogOut />{t('退出登录')}
              </Button>
            ) : (
              <Link to="/login" onClick={close} className={linkClass}><LogIn />{t('登录账号')}</Link>
            )}
          </PopoverContent>
        </Popover>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
