import { useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { useWindowChrome } from '@/providers/desktop-provider'
import { useAccount } from '@/providers/account-provider'
import { useFormErrorToast } from '@/hooks/use-error-toast'
import { useLocale } from '@/i18n/locale-provider'
import { officialUrl } from '@/lib/official-url'
import { DesktopSettingsLayout } from '@/shell/desktop-shell'
import { MacSettingsLayout } from '@/shell/mac-shell'
import { SettingsProvider } from './components/settings-provider'
import { SettingsPageHeader } from './components/settings-page-header'
import { GeneralSettings } from './components/general-settings'
import { AppearanceSettings } from './components/appearance-settings'
import { BrowserSettings } from './components/browser-settings'
import { StorageSettings } from './components/storage-settings'
import { LocalSettings } from './components/local-settings'
import { ModelSettings } from './components/model-settings'

function AccountSettings() {
  const { account, signOut, status } = useAccount()
  const signedIn = status === 'signedIn'
  const [busy, setBusy] = useState(false)
  const report = useFormErrorToast()
  const { t } = useLocale()
  async function leave() {
    setBusy(true)
    try { await signOut() }
    catch (cause) { report(cause instanceof Error ? cause.message : '退出登录失败，请重试。') }
    finally { setBusy(false) }
  }
  return (
    <section className="space-y-5" aria-labelledby="settings-heading">
      <SettingsPageHeader title={t('账号与安全')} description={t(signedIn ? '管理账号名称、登录邮箱和密码。' : '当前使用本地工作空间，登录后可以访问云端配置。')} />
      {signedIn ? <>
        {account && <div><p className="font-medium">{account.name}</p><p className="text-muted-foreground text-sm">{account.email}</p></div>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => window.open(officialUrl('/dashboard'), '_blank', 'noopener,noreferrer')}>
            {t('管理账号')}<ArrowUpRight />
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void leave()}>{t('退出登录')}</Button>
        </div>
      </> : <Button nativeButton={false} render={<Link to="/login" />}>{t('登录账号')}</Button>}
    </section>
  )
}

function Section() {
  const { pathname } = useLocation()
  const { t } = useLocale()
  switch (pathname.replace(/\/$/, '')) {
    case '/settings/appearance': return <AppearanceSettings />
    case '/settings/models': return <ModelSettings />
    case '/settings/browsers': return <BrowserSettings />
    case '/settings/storage': return <StorageSettings />
    case '/settings/local': return <LocalSettings />
    case '/settings/profile': return <AccountSettings />
    case '/settings/security': return <Navigate replace to="/settings/profile" />
    case '/settings':
    case '/settings/general': return (
      <section className="space-y-5" aria-labelledby="settings-heading">
        <SettingsPageHeader title={t('常规')} description={t('为此设备选择界面语言。')} />
        <GeneralSettings />
      </section>
    )
    default: return <Navigate replace to="/settings" />
  }
}

export function SettingsPage() {
  const { mac } = useWindowChrome()
  const Layout = mac ? MacSettingsLayout : DesktopSettingsLayout
  return (
    <SettingsProvider>
      <div className="bg-sidebar relative flex h-full min-h-0 flex-col">
        <Layout><Section /></Layout>
      </div>
    </SettingsProvider>
  )
}
