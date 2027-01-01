'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { MonitorIcon } from 'lucide-react'
import { DESKTOP_READY_URL, githubReleases, parseDesktopCallback } from '@solipaw/contracts'
import { useErrorToast } from '@/hooks/use-error-toast'
import { Button } from '@solipaw/ui/components/button'
import { Spinner } from '@solipaw/ui/components/spinner'
import { api } from '@/lib/api-client'
import { useLocale } from '@/i18n/locale-provider'

/**
 * 已登录的网页把会话交给桌面端：服务器给出一次性的 `solipaw://auth/handoff` 链接，桌面端认领后由这个浏览器批准，
 * 会话经 HTTPS 发给桌面端自己的设备，链接里没有会话。
 */
export function useOpenDesktop() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const open = useCallback(async () => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const result = await api<{ url: string }>('/api/account/desktop-login/launch', { auth: 'public', method: 'POST', body: '{}' })
      // 协议无法可靠探测应用是否已安装：保留当前页面，用户可以重试或下载。
      if (parseDesktopCallback(result.url)?.kind !== 'handoff') throw new Error('桌面端登录链接无效，请重试。')
      window.location.assign(result.url)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法打开桌面端，请重试或下载客户端。')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }, [])
  return { open, busy, error }
}

/** 浏览器里已有登录会话：打开桌面端、下载或进入控制台。 */
export function OpenDesktopActions() {
  const { t } = useLocale()
  const { open, busy, error } = useOpenDesktop()
  useErrorToast(error)
  return (
    <div className="space-y-3">
      <Button type="button" className="h-11 w-full" disabled={busy} onClick={() => void open()}>
        {busy ? <><Spinner />{t('正在打开应用…')}</> : <><MonitorIcon aria-hidden="true" />{t('打开桌面端')}</>}
      </Button>
      <Button nativeButton={false} variant="outline" className="h-11 w-full" render={<a href={`${githubReleases}/latest`} target="_blank" rel="noreferrer" />}>
        {t('下载桌面版')}
      </Button>
      <Button nativeButton={false} variant="ghost" className="h-11 w-full" render={<Link href="/dashboard" />}>
        {t('进入控制台')}
      </Button>
      <p className="text-muted-foreground text-xs leading-5">{t('如果应用没有自动打开，请点击「打开桌面端」，并允许浏览器打开 巧狸。')}</p>
    </div>
  )
}

/** 邮箱已验证或 Google 已授权，会话由发起的桌面端自己领取：只需唤起桌面端，不需要在这里登录。 */
export function ReturnToDesktopActions() {
  const { t } = useLocale()
  const launched = useRef(false)
  const launch = () => window.location.assign(DESKTOP_READY_URL)
  useEffect(() => {
    if (launched.current) return
    launched.current = true
    launch()
  }, [])
  return (
    <div className="space-y-3">
      <Button type="button" className="h-11 w-full" onClick={launch}>
        <MonitorIcon aria-hidden="true" />{t('返回桌面端')}
      </Button>
      <Button nativeButton={false} variant="outline" className="h-11 w-full" render={<a href={`${githubReleases}/latest`} target="_blank" rel="noreferrer" />}>
        {t('下载桌面版')}
      </Button>
      <p className="text-muted-foreground text-xs leading-5">{t('如果应用没有自动打开，请点击「返回桌面端」，并允许浏览器打开 巧狸。')}</p>
    </div>
  )
}
