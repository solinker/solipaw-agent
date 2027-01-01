import { githubReleases } from '@solipaw/contracts/desktop-release'
import type { Metadata } from 'next'
import { Fragment } from 'react'
import { AppWindow, ArrowDownToLine, Laptop, Monitor, ShieldCheck, UserRound } from 'lucide-react'
import { buttonVariants } from '@solipaw/ui/components/button'
import { LegalLinks } from '@/components/legal-links'
import { getRequestLocale } from '@/i18n/request-locale'
import { dashboardText } from '@/i18n/dashboard-translations'
import { BRAND_NAME } from '@/lib/brand'
import { readBrowserLicense } from '@/services/admin-browser-licenses'
import { getAppPayload } from '@/services/app-payload'
import { listDevices } from '@/services/business/devices'
import { requireUser } from '@/services/session'
import { AuthWindowBar } from '../_components/auth-window-bar'
import { AccountProfile, DashboardActions } from './account'

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: dashboardText(await getRequestLocale())('用户控制台') + ' · ' + BRAND_NAME,
    robots: { index: false, follow: false },
  }
}

const platformLabel = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

export default async function DashboardPage() {
  const user = await requireUser()
  const payload = await getAppPayload()
  const pool = payload.db.pool
  const [license, devices, profile, locale] = await Promise.all([
    readBrowserLicense(pool, { ownerId: user.id }),
    listDevices({ pool, ownerId: user.id }),
    payload.findByID({
      collection: 'users', id: user.id, depth: 0, select: { hasLocalPassword: true }, showHiddenFields: true,
    }),
    getRequestLocale(),
  ])
  const t = dashboardText(locale)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
  const licenseRows = [
    ['授权状态', t(license.revoked ? '已停用' : '正常')],
    ['每台设备并发上限', license.maxConcurrency],
    ['占用名额的设备', license.devices],
    ['运行中的浏览器', license.active],
  ] as const
  return (
    <div className="bg-muted/30 flex min-h-dvh flex-col">
      <AuthWindowBar className="border-b" />
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 px-5 py-8 sm:px-8 sm:py-12">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="font-display text-3xl font-semibold tracking-tight">{t('用户控制台')}</h1>
          <DashboardActions />
        </div>
        <div className="grid gap-5 md:grid-cols-2">
          <section id="account" className="bg-card flex min-w-0 flex-col gap-5 rounded-2xl border p-6">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <UserRound className="text-primary size-5" aria-hidden />{t('账号与安全')}
            </h2>
            <AccountProfile key={user.id} email={user.email} name={user.name}
              hasLocalPassword={profile.hasLocalPassword !== false} />
          </section>
          <section id="license" className="bg-card flex flex-col gap-5 rounded-2xl border p-6">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <ShieldCheck className="text-primary size-5" aria-hidden />{t('浏览器并发授权')}
            </h2>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-4 text-sm">
              {licenseRows.map(([label, value]) => (
                <Fragment key={label}>
                  <dt className="text-muted-foreground">{t(label)}</dt>
                  <dd className="text-right font-medium tabular-nums">{value}</dd>
                </Fragment>
              ))}
            </dl>
            <p className="text-muted-foreground mt-auto border-t pt-4 text-xs leading-relaxed">
              {t('每台设备单独计算并发。运行数量为所有设备的合计，同一浏览器中的多个标签页共用一个名额。')}
            </p>
          </section>
        </div>
        <section id="devices" className="bg-card rounded-2xl border px-6">
          <div className="flex flex-wrap items-center justify-between gap-3 py-5">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Laptop className="text-primary size-5" aria-hidden />{t('已登记的设备')}
              <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-xs tabular-nums">{devices.length}</span>
            </h2>
            <a href={`${githubReleases}/latest`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              <ArrowDownToLine aria-hidden />{t('下载桌面版')}
            </a>
          </div>
          {devices.length ? (
            <ul className="border-t">
              {devices.map(device => (
                <li key={device.id} className="flex flex-wrap items-center justify-between gap-3 border-b py-4 text-sm last:border-b-0">
                  <div className="flex min-w-0 items-center gap-3">
                    <Monitor aria-hidden className="text-muted-foreground size-5 shrink-0" />
                    <div className="min-w-0">
                      <p className="font-medium wrap-anywhere">{device.name}</p>
                      <p className="text-muted-foreground text-xs">{platformLabel[device.platform]} · {device.appVersion}</p>
                    </div>
                  </div>
                  <p className="text-muted-foreground text-xs">{t('最近在线')} <time dateTime={device.lastSeenAt}>{date.format(new Date(device.lastSeenAt))} UTC</time></p>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-muted-foreground flex flex-col items-center gap-3 border-t py-8 text-center text-sm">
              <AppWindow className="size-8" aria-hidden />
              <p>{t('尚未登记设备。在桌面客户端登录后，你的设备会显示在这里。')}</p>
            </div>
          )}
        </section>
      </main>
      <footer className="border-t p-6 text-sm"><LegalLinks /></footer>
    </div>
  )
}
