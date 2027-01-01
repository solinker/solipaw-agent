'use client'

import Link from 'next/link'
import { CircleAlertIcon, CircleCheckIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { useLocale } from '@/i18n/locale-provider'
import { AuthPanel } from '../../../_components/auth-panel'
import { ReturnToDesktopActions } from '../../../_components/open-desktop'

/**
 * 系统浏览器批准桌面端的登录（网页交接）之后：会话由桌面端自己领取，这里唤起桌面端（`solipaw://auth/ready`），
 * 客户端验证设备凭据后完成登录。
 */
export function DesktopAuthResult({ failed }: { failed: boolean }) {
  const { t } = useLocale()
  return (
    <AuthPanel
      titleId="desktop-auth-title"
      title={t(failed ? '桌面端授权失败' : '已授权桌面端')}
      description={t(failed
        ? '授权已失效，或当前浏览器没有登录对应账号。请回到网页，重新点击「打开桌面端」。'
        : '请返回 巧狸 应用继续使用。此页面可以关闭。')}
      descriptionRole="status"
      media={failed ? <CircleAlertIcon /> : <CircleCheckIcon />}
      tone={failed ? 'destructive' : 'success'}
      footer={
        <Button variant="link" nativeButton={false} render={<Link href="/dashboard" />}>
          {t('进入控制台')}
        </Button>
      }
    >
      {!failed && <ReturnToDesktopActions />}
    </AuthPanel>
  )
}
