'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { CircleCheckIcon, LinkIcon, MailCheckIcon } from 'lucide-react'
import { api, RequestError } from '@/lib/api-client'
import { useErrorToast } from '@/hooks/use-error-toast'
import { Button } from '@solipaw/ui/components/button'
import { Spinner } from '@solipaw/ui/components/spinner'
import { useLocale } from '@/i18n/locale-provider'
import { remainingWaitSeconds, retryAfterDeadline } from '../_lib/auth-rate-limit'
import { AuthPanel } from './auth-panel'
import { ReturnToDesktopActions } from './open-desktop'

interface Activation { authenticated: boolean; desktop: boolean }

// Only the browser holding the matching registration cookie receives a session.
export function VerifyEmailContent({ token }: { token: string | null }) {
  const { t } = useLocale()
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(!token)
  const [activation, setActivation] = useState<'desktop' | 'login' | null>(null)
  useErrorToast(error)
  const [busy, setBusy] = useState(Boolean(token))
  const [remaining, setRemaining] = useState(0)
  const deadline = useRef(0)
  const request = useRef<AbortController | null>(null)

  const activate = async () => {
    if (!token || request.current || Date.now() < deadline.current) return
    const controller = new AbortController()
    request.current = controller
    let navigating = false
    setBusy(true)
    setError('')
    try {
      const result = await api<{ verified: boolean } & Activation>('/api/account/email-verification/activate', {
        auth: 'public', method: 'POST', body: JSON.stringify({ token }), signal: controller.signal, timeoutMs: 20_000,
      })
      if (controller.signal.aborted) return
      if (result.authenticated) {
        window.location.replace('/dashboard')
        navigating = true
      } else {
        setActivation(result.desktop ? 'desktop' : 'login')
      }
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof RequestError && ['VERIFICATION_LINK_EXPIRED', 'VERIFICATION_LINK_INVALID'].includes(cause.code)) {
        setExpired(true)
        return
      }
      if (cause instanceof RequestError && cause.status === 429) {
        deadline.current = retryAfterDeadline(cause.retryAfterSeconds, Date.now())
        setRemaining(remainingWaitSeconds(deadline.current, Date.now()))
      }
      setError(cause instanceof Error ? cause.message : '请求失败，请重试。')
    } finally {
      if (!controller.signal.aborted && !navigating) {
        request.current = null
        setBusy(false)
      }
    }
  }
  useEffect(() => {
    // A discarded Strict Mode effect must not consume the one-use browser credential.
    // Aborting after dispatch cannot undo an activation that has reached the server.
    const start = window.setTimeout(() => void activate(), 0)
    return () => {
      window.clearTimeout(start)
      request.current?.abort()
      request.current = null
    }
  }, [token])
  useEffect(() => {
    const timer = window.setInterval(() => setRemaining(remainingWaitSeconds(deadline.current, Date.now())), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const verified = activation !== null
  return (
    <AuthPanel
      titleId="activation-title"
      title={t(verified ? '邮箱已验证' : '激活你的账号')}
      media={verified ? <CircleCheckIcon /> : expired ? <LinkIcon /> : <MailCheckIcon />}
      tone={verified ? 'success' : expired ? 'destructive' : 'default'}
      descriptionRole="status"
      description={t(activation === 'desktop' ? '邮箱已验证，回到 巧狸 桌面端即可继续，无需再次登录。'
        : verified ? '邮箱验证已完成，请登录以继续。'
        : expired ? '验证链接无效或已过期，请登录后重新发送验证邮件。'
        : busy ? '正在验证邮箱，完成注册。' : '点击下方按钮验证邮箱，完成注册。')}
      footer={verified ? undefined :
        <Button nativeButton={false} variant="link" className="text-foreground hover:text-primary h-11 px-1 font-medium" render={<Link href="/check-email" />}>{t('返回验证页面')}</Button>
      }
    >
      <div className="space-y-6">
        {!expired && !verified && (
          <Button className="h-11 w-full" disabled={busy || remaining > 0} onClick={() => void activate()}>
            {busy ? <><Spinner />{t('正在验证…')}</> : remaining > 0 ? t('{seconds} 秒后重试', { seconds: remaining }) : t('验证邮箱')}
          </Button>
        )}
        {activation === 'desktop' && <ReturnToDesktopActions />}
        {(expired || activation === 'login') && <Button nativeButton={false} className="h-11 w-full" render={<Link href="/login" />}>{t('前往登录')}</Button>}
      </div>
    </AuthPanel>
  )
}
