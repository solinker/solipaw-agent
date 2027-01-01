'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { KeyRoundIcon, MailCheckIcon, MailIcon, RotateCwIcon } from 'lucide-react'
import { useFormErrorToast } from '@/hooks/use-error-toast'
import { Button } from '@solipaw/ui/components/button'
import { Field, FieldGroup, FieldLabel } from '@solipaw/ui/components/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@solipaw/ui/components/input-group'
import { Spinner } from '@solipaw/ui/components/spinner'
import { api, RequestError } from '@/lib/api-client'
import { useLocale } from '@/i18n/locale-provider'
import { AuthPanel } from '../../_components/auth-panel'
import { isHumanCheckRejection, useHumanCheck, type HumanCheckConfig } from '../../_components/human-check'
import { remainingWaitSeconds, retryAfterDeadline } from '../../_lib/auth-rate-limit'
import {
  authRouteWithNext,
  clearAuthEmailDraft,
  readAuthEmailDraft,
  validateAuthEmail,
  writeAuthEmailDraft,
} from '../../_lib/auth-email-draft'

/**
 * 找回密码：提交邮箱后服务器只在该邮箱有账号、且没超过冷却（60 秒）与每日次数时才发重设邮件，回应却总是一样，
 * 所以页面不说账号是否存在，只说“如果该邮箱已注册”。重新发送按服务器给的 `retryAfterSeconds` 倒计时。
 * 邮件里的链接打开 /reset-password。每次发送都带无感人机验证（human-check.tsx），同一来源发得太多时服务器按 429 倒计时。
 */
export function ForgotPasswordContent({
  humanCheck,
  next,
}: {
  humanCheck?: HumanCheckConfig
  next?: string
}) {
  const { t } = useLocale()
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState('')
  const [sentTo, setSentTo] = useState('')
  const [busy, setBusy] = useState(false)
  const reportError = useFormErrorToast()
  const [remaining, setRemaining] = useState(0)
  const deadline = useRef(0)
  const request = useRef<AbortController | null>(null)
  const emailInput = useRef<HTMLInputElement>(null)
  const check = useHumanCheck({
    config: humanCheck,
    // The collapsed check takes no room, including the gap above it.
    className: sentTo ? 'data-collapsed:-mt-6' : 'data-collapsed:-mt-5',
  })
  const submitting = busy || check.waiting

  useEffect(() => {
    const draft = readAuthEmailDraft()
    if (draft) setEmail((current) => current || draft)
  }, [])
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    const timer = window.setInterval(() => setRemaining(remainingWaitSeconds(deadline.current, Date.now())), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const send = (address: string) => {
    if (request.current || check.waiting || check.blocked || Date.now() < deadline.current) return
    check.run((captchaVerifyParam) => deliver(address, captchaVerifyParam))
  }
  /** Resolves false when the server rejected the captcha; the captcha then asks for a challenge and calls again. */
  const deliver = async (address: string, captchaVerifyParam: string | undefined): Promise<boolean> => {
    if (request.current) return true
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    reportError('')
    try {
      const result = await api<{ retryAfterSeconds: number }>('/api/account/password-reset', {
        auth: 'public', method: 'POST', body: JSON.stringify({ email: address, ...(captchaVerifyParam ? { captchaVerifyParam } : {}) }), signal: controller.signal, timeoutMs: 20_000,
      })
      if (controller.signal.aborted) return true
      clearAuthEmailDraft()
      deadline.current = retryAfterDeadline(result.retryAfterSeconds, Date.now())
      setRemaining(remainingWaitSeconds(deadline.current, Date.now()))
      setSentTo(address)
    } catch (cause) {
      if (controller.signal.aborted) return true
      if (isHumanCheckRejection(cause)) return false
      if (cause instanceof RequestError && cause.status === 429) {
        deadline.current = retryAfterDeadline(cause.retryAfterSeconds, Date.now())
        setRemaining(remainingWaitSeconds(deadline.current, Date.now()))
      }
      reportError(cause instanceof Error ? cause.message : '请求失败，请重试。')
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setBusy(false)
      }
    }
    return true
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    reportError('')
    setEmailError('')
    const problem = validateAuthEmail(email)
    if (problem) {
      setEmailError(problem)
      reportError(problem)
      emailInput.current?.focus()
      return
    }
    send(email.trim().toLowerCase())
  }
  // The cooldown belongs to the address that was sent to; another address starts its own.
  const changeEmail = () => {
    deadline.current = 0
    setRemaining(0)
    setSentTo('')
    reportError('')
  }

  const backToLogin = (
    <Button nativeButton={false} variant="link" className="text-foreground hover:text-primary h-11 px-1 font-medium" render={<Link href={authRouteWithNext('/login', next)} />}>
      {t('返回登录')}
    </Button>
  )

  if (sentTo)
    return (
      <AuthPanel
        titleId="forgot-password-title"
        title={t('查看你的邮箱')}
        media={<MailCheckIcon />}
        description={t('如果该邮箱已注册，你会收到重设密码的邮件。')}
        descriptionRole="status"
        footer={
          <>
            <Button type="button" variant="link" className="text-foreground hover:text-primary h-11 px-1 font-medium" onClick={changeEmail}>
              {t('更换邮箱')}
            </Button>
            <span aria-hidden="true" className="px-1">·</span>
            {backToLogin}
          </>
        }
      >
        <div className="flex flex-col gap-6">
          <p className="bg-muted/70 border-border/70 flex items-center gap-2.5 rounded-lg border px-3.5 py-3 text-sm">
            <MailIcon aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
            <span className="min-w-0 font-medium break-all">{sentTo}</span>
          </p>
          {check.element}
          <Button className="h-11 w-full" variant="outline" disabled={submitting || remaining > 0 || check.blocked} onClick={() => send(sentTo)}>
            {submitting ? <><Spinner />{t('正在发送…')}</>
              : remaining > 0 ? t('{seconds} 秒后重新发送', { seconds: remaining })
              : <><RotateCwIcon aria-hidden="true" />{t('重新发送')}</>}
          </Button>
        </div>
      </AuthPanel>
    )
  return (
    <AuthPanel titleId="forgot-password-title" title={t('找回密码')} media={<KeyRoundIcon />} footer={backToLogin}>
      <form noValidate aria-labelledby="forgot-password-title" aria-busy={submitting} onSubmit={submit}>
        <FieldGroup className="gap-5">
          <Field data-invalid={Boolean(emailError)}>
            <FieldLabel htmlFor="forgot-password-email">{t('邮箱')}</FieldLabel>
            <InputGroup className="h-11 bg-white has-[[data-slot=input-group-control]:focus-visible]:ring-ring/15 dark:bg-input-background">
              <InputGroupAddon className="pl-3.5">
                <MailIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                ref={emailInput}
                id="forgot-password-email"
                name="email"
                type="email"
                placeholder="you@example.com"
                autoCapitalize="none"
                spellCheck={false}
                autoComplete="email"
                autoFocus
                value={email}
                onChange={(event) => {
                  const value = event.target.value
                  setEmail(value)
                  writeAuthEmailDraft(value)
                  if (emailError) setEmailError('')
                  reportError('')
                }}
                onBlur={() => {
                  const trimmed = email.trim()
                  if (trimmed !== email) {
                    setEmail(trimmed)
                    writeAuthEmailDraft(trimmed)
                  }
                }}
                aria-invalid={Boolean(emailError)}
                aria-describedby={emailError ? 'forgot-password-email-error' : undefined}
                disabled={submitting}
                className="h-full"
                required
                maxLength={254}
              />
            </InputGroup>
            {emailError && <span className="sr-only" id="forgot-password-email-error">{t(emailError)}</span>}
          </Field>
          {check.element}
          <Button type="submit" className="h-11 w-full" disabled={submitting || remaining > 0 || check.blocked}>
            {submitting ? <><Spinner />{t('正在发送…')}</> : remaining > 0 ? t('{seconds} 秒后重试', { seconds: remaining }) : t('发送重设邮件')}
          </Button>
        </FieldGroup>
      </form>
    </AuthPanel>
  )
}
