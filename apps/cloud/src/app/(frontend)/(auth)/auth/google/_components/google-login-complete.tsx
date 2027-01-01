'use client'

import { CircleCheckIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { useLocale } from '@/i18n/locale-provider'
import { AuthPanel } from '../../../_components/auth-panel'
import { OpenDesktopActions, ReturnToDesktopActions } from '../../../_components/open-desktop'

/**
 * Google authorised this browser. A sign-in the desktop app started is redeemed by the app itself, so
 * this page only wakes it; a sign-in started in the browser offers to hand a session to the app.
 */
export function GoogleLoginComplete({ desktopInitiated, desktopComplete }: { desktopInitiated: boolean; desktopComplete: boolean }) {
  const { t } = useLocale()
  return (
    <AuthPanel
      titleId="google-login-title"
      title={t(desktopComplete ? '桌面端已登录' : 'Google 授权成功')}
      description={t(desktopComplete
        ? '你已在 巧狸 应用中登录，可以关闭此页面。'
        : desktopInitiated ? '请返回 巧狸 应用继续使用。此页面可以关闭。' : '已完成 Google 登录。你可以打开桌面端，或前往控制台管理账号。')}
      descriptionRole="status"
      media={<CircleCheckIcon />}
      tone="success"
      footer={desktopInitiated ? (
        <Button variant="link" nativeButton={false} render={<a href="/dashboard" />}>
          {t('进入控制台')}
        </Button>
      ) : undefined}
    >
      {!desktopComplete && (desktopInitiated ? <ReturnToDesktopActions /> : <OpenDesktopActions />)}
    </AuthPanel>
  )
}
