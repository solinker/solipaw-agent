'use client'

import Link from 'next/link'
import { MailCheckIcon, MailIcon, RotateCwIcon } from 'lucide-react'
import { useErrorToast } from '@/hooks/use-error-toast'
import { Button } from '@solipaw/ui/components/button'
import { Spinner } from '@solipaw/ui/components/spinner'
import { useLocale } from '@/i18n/locale-provider'
import { loginReturnPath } from '@/lib/auth-navigation'
import { useEmailVerification } from '../_hooks/use-email-verification'
import { authRouteWithNext } from '../_lib/auth-email-draft'
import { AuthPanel } from './auth-panel'

export function CheckEmailContent({ next }: { next?: string }) {
  const { t } = useLocale()
  const returnPath = loginReturnPath(next)
  const { status, loading, busy, error, remaining, unavailable, watching, refresh } =
    useEmailVerification(returnPath)
  const mailFailed = status?.status === 'pending' && !status.emailSent
  useErrorToast(error || (mailFailed && !busy ? '账号已创建，但验证邮件未能发送，请稍后重试或联系支持。' : ''))
  const verified = status?.status === 'verified'
  return (
    <AuthPanel
      titleId="verification-title"
      title={t(verified ? '邮箱已验证' : '验证你的邮箱')}
      media={verified ? <MailCheckIcon /> : <MailIcon />}
      tone={verified ? 'success' : 'default'}
      footer={
        <>
          <Button nativeButton={false} variant="link" className="text-foreground hover:text-primary h-11 px-1 font-medium" render={<Link href={authRouteWithNext('/register', next)} />}>{t('更换邮箱')}</Button>
          {!verified && !unavailable && (
            <>
              <span aria-hidden="true" className="px-1">·</span>
              <Button nativeButton={false} variant="link" className="text-foreground hover:text-primary h-11 px-1 font-medium" render={<Link href={authRouteWithNext('/login', next)} />}>{t('返回登录')}</Button>
            </>
          )}
        </>
      }
    >
      <div className="space-y-6">
        {loading ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm" role="status"><Spinner />{t('正在检查验证状态…')}</p>
        ) : status && !unavailable && (
          <div className="space-y-4" role="status">
            <p className="text-muted-foreground flex items-center gap-2 text-sm leading-6">{t(verified
              ? '邮箱验证已完成，请登录以继续。'
              : status.emailSent ? '验证邮件已发送。请点击邮件中的链接完成注册。' : '请重新发送验证邮件。')}</p>
            <p className="bg-muted/70 border-border/70 flex items-center gap-2.5 rounded-lg border px-3.5 py-3 text-sm">
              <MailIcon aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
              <span className="min-w-0 font-medium break-all">{status.email}</span>
            </p>
          </div>
        )}
        {!loading && !verified && !unavailable && (
          <div className="space-y-3">
            <Button className="h-11 w-full" onClick={() => void refresh('check')} disabled={busy}>
              {t('我已验证，检查状态')}
            </Button>
            <Button className="h-11 w-full" variant="outline" disabled={busy || remaining > 0 || !status} onClick={() => void refresh('resend')}>
              {busy ? <><Spinner />{t('正在发送…')}</> : remaining > 0 ? t('{seconds} 秒后重新发送', { seconds: remaining }) : <><RotateCwIcon aria-hidden="true" />{t('重新发送验证邮件')}</>}
            </Button>
            <p className="text-muted-foreground pt-1 text-xs leading-5">{t('未收到邮件？请检查垃圾邮件文件夹。链接 24 小时有效。')}</p>
            {watching && status?.emailSent && (
              <p className="text-muted-foreground flex items-center gap-2 text-xs leading-5">
                <span aria-hidden="true" className="relative flex size-2">
                  <span className="bg-primary/60 absolute inline-flex size-full animate-ping rounded-full" />
                  <span className="bg-primary relative inline-flex size-2 rounded-full" />
                </span>
                {t('在此浏览器打开邮件链接，验证后将自动进入控制台。')}
              </p>
            )}
          </div>
        )}
        {(verified || unavailable) && (
          <Button nativeButton={false} className="h-11 w-full" render={<Link href={authRouteWithNext('/login', next)} />}>{t('前往登录')}</Button>
        )}
      </div>
    </AuthPanel>
  )
}
