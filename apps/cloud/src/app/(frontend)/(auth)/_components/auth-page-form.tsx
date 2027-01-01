'use client'

import Link from 'next/link'
import { api, RequestError } from '../../../../lib/api-client'
import { loginReturnPath } from '../../../../lib/auth-navigation'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRightIcon, MailIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { Field, FieldGroup, FieldLabel } from '@solipaw/ui/components/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@solipaw/ui/components/input-group'
import { Separator } from '@solipaw/ui/components/separator'
import { Spinner } from '@solipaw/ui/components/spinner'
import { useFormErrorToast } from '@/hooks/use-error-toast'
import { useLocale } from '@/i18n/locale-provider'
import { AuthPanel } from './auth-panel'
import { AuthPasswordInput } from './auth-password-input'
import { NewPasswordFields } from './new-password-fields'
import { remainingWaitSeconds, retryAfterDeadline } from '../_lib/auth-rate-limit'
import {
  authRouteWithNext,
  clearAuthEmailDraft,
  readAuthEmailDraft,
  validateAuthEmail,
  writeAuthEmailDraft,
} from '../_lib/auth-email-draft'
import { isHumanCheckRejection, useHumanCheck, type HumanCheckConfig } from './human-check'
import { GoogleAuthButton } from './google-auth-button'
import {
  AuthLegalConsentCheckbox,
  AuthLegalConsentDialog,
  useAuthConsentDocuments,
} from './auth-legal-consent'
import { newPasswordSchema, PASSWORD_MAX_LENGTH } from '@/lib/password-policy'
import { isRegistrationEmailAllowed, unsupportedRegistrationEmail } from '@/lib/registration-email-domain'

const AUTH_REQUEST_TIMEOUT_MS = 20_000

/**
 * 登录与注册表单。注册总要验证邮箱，成功后去 /check-email；登录到未验证的账号同样去那里。
 * 注册带无感人机验证（human-check.tsx）：平时看不见，提交时先取验证参数再发请求，可疑时验证码弹出二次验证。登录平时
 * 不验证；同一地址失败几次后服务端回 `HUMAN_CHECK_REQUIRED`，表单这时才开始验证，通过后自动重发。
 */
export function AuthPageForm({
  mode,
  next,
  humanCheck,
  googleEnabled = false,
}: {
  mode: 'login' | 'register'
  next?: string
  humanCheck?: HumanCheckConfig
  googleEnabled?: boolean
}) {
  const { t } = useLocale()
  const registering = mode === 'register'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [emailError, setEmailError] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [confirmationError, setConfirmationError] = useState('')
  const [busy, setBusy] = useState(false)
  const [googleBusy, setGoogleBusy] = useState(false)
  const [agreed, setAgreed] = useState(false)
  const [pendingConsentAction, setPendingConsentAction] = useState<'submit' | 'google' | null>(null)
  const consentDocuments = useAuthConsentDocuments()
  const requiresConsent = consentDocuments.length > 0
  const check = useHumanCheck({
    config: humanCheck,
    onDemand: !registering,
    unavailableMessage: registering ? '注册服务暂时不可用，请稍后重试' : '登录服务暂时不可用，请稍后重试',
    // The collapsed check takes no room, including the form's gap above it.
    className: 'data-collapsed:-mt-4',
  })
  const submitting = busy || check.waiting
  const formDisabled = submitting || googleBusy
  const [deadline, setDeadline] = useState(0)
  const [remaining, setRemaining] = useState(0)
  const deadlineRef = useRef(0)
  const request = useRef<AbortController | null>(null)
  const googleStartRef = useRef<(() => void) | null>(null)
  const emailInput = useRef<HTMLInputElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const confirmationInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const draft = readAuthEmailDraft()
    if (draft) setEmail((current) => current || draft)
  }, [])
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (!deadline) return
    const update = () => {
      const next = remainingWaitSeconds(deadline, Date.now())
      setRemaining(next)
      if (!next) {
        setDeadline(0)
        deadlineRef.current = 0
      }
    }
    update()
    const interval = window.setInterval(update, 1000)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', update)
    }
  }, [deadline])

  const reportError = useFormErrorToast()

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (googleBusy || request.current || check.waiting || Date.now() < deadlineRef.current || check.blocked) return
    reportError('')
    setEmailError('')
    setPasswordError('')
    setConfirmationError('')

    const emailProblem = validateAuthEmail(email) ??
      (registering && !isRegistrationEmailAllowed(email) ? unsupportedRegistrationEmail : null)
    if (emailProblem) {
      setEmailError(emailProblem)
      reportError(emailProblem)
      emailInput.current?.focus()
      return
    }
    if (registering) {
      const passwordValidation = newPasswordSchema.safeParse(password)
      if (!passwordValidation.success) {
        const problem = passwordValidation.error.issues[0]!.message
        setPasswordError(problem)
        reportError(problem)
        passwordInput.current?.focus()
        return
      }
      if (password !== confirmPassword) {
        const problem = '两次输入的密码不一致。'
        setConfirmationError(problem)
        reportError(problem)
        confirmationInput.current?.focus()
        return
      }
    } else if (!password) {
      const problem = '请输入密码'
      setPasswordError(problem)
      reportError(problem)
      passwordInput.current?.focus()
      return
    }
    if (requiresConsent && !agreed) {
      setPendingConsentAction('submit')
      return
    }
    check.run(send)
  }

  const handleAgreeConsent = () => {
    const action = pendingConsentAction
    setAgreed(true)
    setPendingConsentAction(null)
    if (action === 'submit') {
      check.run(send)
    } else if (action === 'google') {
      googleStartRef.current?.()
    }
  }

  /** Resolves false when the server rejected the captcha; the captcha then asks for a challenge and calls again. */
  const send = async (captchaVerifyParam?: string): Promise<boolean> => {
    if (request.current) return true
    setBusy(true)
    const controller = new AbortController()
    request.current = controller
    let navigating = false
    try {
      const credentials = { email: email.trim().toLowerCase(), password }
      const result = await api<{ verificationRequired?: boolean }>(registering ? '/api/account/register' : '/api/account/login', {
        auth: 'public',
        method: 'POST',
        body: JSON.stringify(
          registering
            ? {
                ...credentials,
                confirmPassword,
                ...(captchaVerifyParam ? { captchaVerifyParam } : {}),
              }
            : { ...credentials, ...(captchaVerifyParam ? { captchaVerifyParam } : {}) }
        ),
        signal: controller.signal,
        timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
      })
      if (controller.signal.aborted) return true
      clearAuthEmailDraft()
      setPassword('')
      setConfirmPassword('')
      window.location.replace(
        registering || result.verificationRequired
          ? authRouteWithNext('/check-email', next)
          : loginReturnPath(next)
      )
      navigating = true
    } catch (cause) {
      if (controller.signal.aborted) return true
      // Too many failures from this address: verify, then send the same sign-in again without another click.
      if (
        !registering &&
        cause instanceof RequestError &&
        cause.code === 'HUMAN_CHECK_REQUIRED' &&
        check.demand(send)
      )
        return true
      if (isHumanCheckRejection(cause)) return false
      if (cause instanceof RequestError && cause.status === 429) {
        const until = retryAfterDeadline(cause.retryAfterSeconds, Date.now())
        deadlineRef.current = until
        setDeadline(until)
        setRemaining(remainingWaitSeconds(until, Date.now()))
      }
      reportError(
        registering && cause instanceof RequestError && cause.code === 'TIMEOUT'
          ? '请求超时，请稍后重试；若注册已完成，可直接登录。'
          : cause instanceof Error && cause.message
            ? cause.message
            : '请求失败，请重试。'
      )
    } finally {
      if (!controller.signal.aborted && !navigating) {
        setBusy(false)
        request.current = null
      }
    }
    return true
  }

  return (
    <AuthPanel
      titleId="auth-title"
      title={t(registering ? '创建你的账号' : '欢迎回来')}
      description={t(registering
        ? '使用邮箱注册，完成邮箱验证后即可开始使用。'
        : '登录你的 巧狸 账号以继续。')}
      footer={
        <>
          <span>{t(registering ? '已有账号？' : '还没有账号？')}</span>
          <Button
            nativeButton={false}
            variant="link"
            className="text-foreground hover:text-primary h-9 px-1 font-medium"
            render={<Link href={authRouteWithNext(registering ? '/login' : '/register', next)} />}
          >
            {t(registering ? '登录' : '创建账号')}
          </Button>
        </>
      }
    >
      {googleEnabled && (
        <>
          <GoogleAuthButton
            disabled={submitting}
            onBusyChange={setGoogleBusy}
            startRef={googleStartRef}
            onBeforeStart={() => {
              if (!requiresConsent || agreed) return true
              setPendingConsentAction('google')
              return false
            }}
          />
          <div className="text-muted-foreground my-5 flex items-center gap-3 text-xs">
            <Separator className="flex-1" />
            <span>{t('或使用邮箱')}</span>
            <Separator className="flex-1" />
          </div>
        </>
      )}
      <form noValidate onChange={() => reportError('')} aria-labelledby="auth-title" aria-busy={submitting} onSubmit={submit}>
        <FieldGroup className="gap-4">
          <Field data-invalid={Boolean(emailError)}>
            <FieldLabel htmlFor="auth-email">{t('邮箱')}</FieldLabel>
            <InputGroup className="h-11 bg-white has-[[data-slot=input-group-control]:focus-visible]:ring-ring/15 dark:bg-input-background">
              <InputGroupAddon className="pl-3.5">
                <MailIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                ref={emailInput}
                id="auth-email"
                name="email"
                type="email"
                placeholder={registering ? 'you@gmail.com' : 'you@example.com'}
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
                }}
                onBlur={() => {
                  const trimmed = email.trim()
                  if (trimmed !== email) {
                    setEmail(trimmed)
                    writeAuthEmailDraft(trimmed)
                  }
                }}
                aria-invalid={Boolean(emailError)}
                aria-describedby={emailError ? 'auth-email-error' : undefined}
                disabled={formDisabled}
                className="h-full"
                required
                maxLength={254}
              />
            </InputGroup>
            {emailError && (
              <span id="auth-email-error" className="sr-only">
                {t(emailError)}
              </span>
            )}
          </Field>
          {registering ? (
            <NewPasswordFields
              label="密码"
              password={password}
              confirmPassword={confirmPassword}
              onPasswordChange={(value) => {
                setPassword(value)
                if (passwordError) setPasswordError('')
                if (confirmationError) setConfirmationError('')
              }}
              onConfirmPasswordChange={(value) => {
                setConfirmPassword(value)
                if (confirmationError) setConfirmationError('')
              }}
              passwordError={passwordError}
              confirmationError={confirmationError}
              passwordRef={passwordInput}
              confirmationRef={confirmationInput}
              disabled={formDisabled}
            />
          ) : (
            <Field data-invalid={Boolean(passwordError)}>
              <div className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-2">
                <FieldLabel htmlFor="auth-password" className="col-start-1 row-start-1">
                  {t('密码')}
                </FieldLabel>
                <div className="col-span-2 row-start-2">
                  <AuthPasswordInput
                    label={t('密码')}
                    ref={passwordInput}
                    id="auth-password"
                    name="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value)
                      if (passwordError) setPasswordError('')
                    }}
                    aria-invalid={Boolean(passwordError)}
                    aria-describedby={passwordError ? 'auth-password-error' : undefined}
                    disabled={formDisabled}
                    required
                    maxLength={PASSWORD_MAX_LENGTH}
                  />
                </div>
                <Link
                  href={authRouteWithNext('/forgot-password', next)}
                  className="text-muted-foreground hover:text-primary col-start-2 row-start-1 justify-self-end text-sm underline-offset-4 hover:underline"
                >
                  {t('忘记密码？')}
                </Link>
              </div>
              {passwordError && (
                <span id="auth-password-error" className="sr-only">
                  {t(passwordError)}
                </span>
              )}
            </Field>
          )}
          {check.element}
          <Button
            type="submit"
            className="group/submit mt-1 h-11 w-full text-sm tabular-nums"
            disabled={formDisabled || remaining > 0 || check.blocked}
          >
            {submitting ? (
              <>
                <Spinner />
                {t(registering ? '正在注册…' : '正在登录…')}
              </>
            ) : remaining > 0 ? (
              t('{seconds} 秒后重试', { seconds: remaining })
            ) : (
              <>
                {t(registering ? '创建账号' : '登录')}
                <ArrowRightIcon
                  aria-hidden="true"
                  data-icon="inline-end"
                  className="transition-transform group-hover/submit:translate-x-0.5"
                />
              </>
            )}
          </Button>
          <AuthLegalConsentCheckbox
            checked={agreed}
            onCheckedChange={setAgreed}
            disabled={formDisabled}
          />
        </FieldGroup>
      </form>
      <AuthLegalConsentDialog
        open={pendingConsentAction !== null}
        mode={mode}
        onOpenChange={(open) => {
          if (!open) setPendingConsentAction(null)
        }}
        onAgree={handleAgreeConsent}
      />
    </AuthPanel>
  )
}
