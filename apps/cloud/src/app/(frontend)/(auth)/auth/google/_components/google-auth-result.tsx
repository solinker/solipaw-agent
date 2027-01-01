'use client'

import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api-client'
import { useLocale } from '@/i18n/locale-provider'
import { Button } from '@solipaw/ui/components/button'
import { useErrorToast } from '@/hooks/use-error-toast'
import { Spinner } from '@solipaw/ui/components/spinner'
import { AuthPanel } from '../../../_components/auth-panel'
import { isHumanCheckRejection, useHumanCheck, type HumanCheckConfig } from '../../../_components/human-check'
import { GoogleLoginComplete } from './google-login-complete'

export function GoogleAuthResult({
  id,
  humanCheck,
  callbackError,
}: {
  id: string | null
  humanCheck: HumanCheckConfig
  callbackError?: string
}) {
  const { t } = useLocale()
  const [email, setEmail] = useState('')
  const [stage, setStage] = useState<'loading' | 'registration' | 'email' | 'complete' | 'error'>(
    id ? 'loading' : 'error'
  )
  const [error, setError] = useState('')
  const [mailFailed, setMailFailed] = useState(false)
  const [retryAfter, setRetryAfter] = useState(0)
  const [busy, setBusy] = useState(false)
  const [desktop, setDesktop] = useState({ initiated: false, complete: false })
  const check = useHumanCheck({
    config: stage === 'registration' ? humanCheck : undefined,
    unavailableMessage: '注册服务暂时不可用，请稍后重试',
    // The collapsed check takes no room, including the gap above it.
    className: 'data-collapsed:-mt-5',
  })
  const pending = useRef<AbortSignal | null>(null)
  const lifecycle = useRef<AbortController | null>(null)
  const completed = useRef(false)
  /** Resolves false when the server rejected the captcha; the captcha then asks for a challenge and calls again. */
  const finish = async (
    captchaVerifyParam?: string,
    signal = lifecycle.current?.signal,
    resendEmail = false
  ): Promise<boolean> => {
    if (!signal || signal.aborted || (pending.current && !pending.current.aborted)) return true
    if (resendEmail || stage === 'registration') setError('')
    pending.current = signal
    setBusy(true)
    try {
      const result = await api<{ next: string; verificationRequired: boolean }>(
        '/api/account/google/finish',
        {
          auth: 'public',
          method: 'POST',
          body: JSON.stringify({
            id,
            ...(captchaVerifyParam ? { captchaVerifyParam } : {}),
            ...(resendEmail ? { resendEmail } : {}),
          }),
          signal,
        }
      )
      if (signal.aborted) return true
      if (result.verificationRequired) {
        setStage('email')
      } else {
        completed.current = true
        setStage('complete')
      }
      setError('')
    } catch (cause) {
      if (signal.aborted) return true
      if (isHumanCheckRejection(cause)) return false
      setError(cause instanceof Error ? cause.message : 'Google 登录失败，请重试。')
    } finally {
      if (pending.current === signal) pending.current = null
      if (!signal.aborted) setBusy(false)
    }
    return true
  }
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    lifecycle.current = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      try {
        const status = await api<{
          email: string
          registrationRequired: boolean
          loginComplete: boolean
          desktopInitiated: boolean
          desktopComplete: boolean
          verificationRequired: boolean
          emailSent: boolean
          retryAfterSeconds: number
          expiresAt: number
        }>('/api/account/google/status?id=' + id, { auth: 'public', signal: controller.signal })
        if (controller.signal.aborted || completed.current) return
        setDesktop({ initiated: status.desktopInitiated, complete: status.desktopComplete })
        if (status.loginComplete) {
          completed.current = true
          setStage('complete')
          return
        }
        setEmail(status.email)
        setStage(status.registrationRequired ? 'registration' : 'email')
        setMailFailed(status.verificationRequired && !status.emailSent)
        setRetryAfter(status.retryAfterSeconds || 0)
        if (!status.registrationRequired && !status.verificationRequired)
          await finish(undefined, controller.signal)
        if (!controller.signal.aborted && !completed.current && status.expiresAt > Date.now())
          timer = setTimeout(() => void poll(), 2000)
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Google 登录失败，请重试。')
          setStage('error')
        }
      }
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
    // Each recovery instance owns exactly one OAuth attempt.
  }, [id])
  useErrorToast(error || (stage === 'error' ? callbackError || 'Google 登录已取消或失效，请重新开始。'
    : stage === 'email' && mailFailed ? '验证邮件发送失败，请稍后重新发送。' : ''))
  if (stage === 'complete' && id) return <GoogleLoginComplete desktopInitiated={desktop.initiated} desktopComplete={desktop.complete} />
  if (stage === 'error')
    return (
      <AuthPanel
        titleId="google-login-title"
        title={t('Google 登录未完成')}
        description={t('请返回应用重新发起 Google 登录。')}
      >
        <Button className="mt-5 w-full" nativeButton={false} render={<a href="/login" />}>
          {t('返回登录')}
        </Button>
      </AuthPanel>
    )
  if (stage === 'loading')
    return (
      <AuthPanel titleId="google-login-title" title={t('正在检查 Google 登录状态…')}>
        <div role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
          <Spinner />
          {t('正在完成 Google 登录，请稍候。')}
        </div>
      </AuthPanel>
    )
  return (
    <AuthPanel
      titleId="google-login-title"
      title={t('使用 Google 继续')}
      footer={
        <Button nativeButton={false} variant="link" render={<a href="/login" />}>
          {t('返回登录')}
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        {email && <p className="text-sm break-all">{email}</p>}
        {stage === 'registration' ? (
          <>
            {check.element}
            <Button
              className="w-full"
              disabled={busy || check.waiting || check.blocked}
              onClick={() => check.run((captchaVerifyParam) => finish(captchaVerifyParam))}
            >
              {(busy || check.waiting) && <Spinner />}
              {t('继续')}
            </Button>
          </>
        ) : (
          <>
            <p role="status" className="text-muted-foreground text-sm">
              {t('请点击邮件链接验证邮箱，验证后将自动完成 Google 登录。')}
            </p>
            <Button
              variant="outline"
              className="self-start"
              disabled={busy || retryAfter > 0}
              onClick={() => void finish(undefined, undefined, true)}
            >
              {retryAfter > 0
                ? t('{seconds} 秒后重试', { seconds: retryAfter })
                : t('重新发送验证邮件')}
            </Button>
          </>
        )}
      </div>
    </AuthPanel>
  )
}
