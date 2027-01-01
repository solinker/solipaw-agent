'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { KeyRoundIcon, LinkIcon } from 'lucide-react'
import { useFormErrorToast } from '@/hooks/use-error-toast'
import { Button } from '@solipaw/ui/components/button'
import { FieldGroup } from '@solipaw/ui/components/field'
import { Spinner } from '@solipaw/ui/components/spinner'
import { api, RequestError } from '@/lib/api-client'
import { useLocale } from '@/i18n/locale-provider'
import { newPasswordSchema } from '@/lib/password-policy'
import { AuthPanel } from '../../_components/auth-panel'
import { NewPasswordFields } from '../../_components/new-password-fields'

/**
 * 邮件里的重设链接（1 小时内有效，只能用一次）：设置新密码后服务器结束这个账号的所有会话（网页与桌面端），
 * 同时验证邮箱并让这个浏览器登录，所以成功后直接进入控制台。链接失效（410 `PASSWORD_RESET_LINK_EXPIRED`）时
 * 去 /forgot-password 重新发送。
 */
export function ResetPasswordContent({ token }: { token: string | null }) {
  const { t } = useLocale()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [confirmationError, setConfirmationError] = useState('')
  const reportError = useFormErrorToast()
  const [expired, setExpired] = useState(!token)
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const confirmationInput = useRef<HTMLInputElement>(null)

  useEffect(() => () => request.current?.abort(), [])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!token || request.current) return
    reportError('')
    setPasswordError('')
    setConfirmationError('')
    const validation = newPasswordSchema.safeParse(password)
    if (!validation.success) {
      const message = validation.error.issues[0]!.message
      setPasswordError(message)
      reportError(message)
      passwordInput.current?.focus()
      return
    }
    if (password !== confirmPassword) {
      const message = '两次输入的密码不一致。'
      setConfirmationError(message)
      reportError(message)
      confirmationInput.current?.focus()
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    let navigating = false
    try {
      await api<{ authenticated: true }>('/api/account/password-reset/complete', {
        auth: 'public', method: 'POST', body: JSON.stringify({ token, password, confirmPassword }),
        signal: controller.signal, timeoutMs: 20_000,
      })
      if (controller.signal.aborted) return
      setPassword('')
      setConfirmPassword('')
      window.location.replace('/dashboard')
      navigating = true
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof RequestError && cause.code === 'PASSWORD_RESET_LINK_EXPIRED') setExpired(true)
      else reportError(cause instanceof Error ? cause.message : '请求失败，请重试。')
    } finally {
      if (!controller.signal.aborted && !navigating) {
        request.current = null
        setBusy(false)
      }
    }
  }

  const footer = (
    <Button nativeButton={false} variant="link" className="text-foreground hover:text-primary h-11 px-1 font-medium" render={<Link href="/login" />}>
      {t('返回登录')}
    </Button>
  )
  if (expired)
    return (
      <AuthPanel
        titleId="reset-password-title"
        title={t('链接已失效')}
        media={<LinkIcon />}
        tone="destructive"
        description={t('重设链接已失效，请重新发送')}
        descriptionRole="status"
        footer={footer}
      >
        <Button nativeButton={false} className="h-11 w-full" render={<Link href="/forgot-password" />}>{t('重新发送')}</Button>
      </AuthPanel>
    )
  return (
    <AuthPanel titleId="reset-password-title" title={t('设置新密码')} media={<KeyRoundIcon />} footer={footer}>
      <form noValidate aria-labelledby="reset-password-title" aria-busy={busy} onSubmit={submit}>
        <FieldGroup className="gap-5">
          <NewPasswordFields
            label="新密码"
            password={password}
            confirmPassword={confirmPassword}
            onPasswordChange={(value) => {
              setPassword(value)
              if (passwordError) setPasswordError('')
              if (confirmationError) setConfirmationError('')
              reportError('')
            }}
            onConfirmPasswordChange={(value) => {
              setConfirmPassword(value)
              if (confirmationError) setConfirmationError('')
              reportError('')
            }}
            passwordError={passwordError}
            confirmationError={confirmationError}
            passwordRef={passwordInput}
            confirmationRef={confirmationInput}
            disabled={busy}
            autoFocus
          />
          <Button type="submit" className="mt-1 h-11 w-full" disabled={busy}>
            {busy ? <><Spinner />{t('正在保存…')}</> : t('保存并登录')}
          </Button>
        </FieldGroup>
      </form>
    </AuthPanel>
  )
}
