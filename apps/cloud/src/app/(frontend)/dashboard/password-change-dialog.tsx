'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@solipaw/ui/components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@solipaw/ui/components/dialog'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { useLocale } from '@/i18n/locale-provider'
import { useFormErrorToast } from '@/hooks/use-error-toast'
import { api } from '@/lib/api-client'
import {
  newPasswordSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_REQUIREMENTS,
} from '@/lib/password-policy'

export function PasswordChangeDialog({ disabled }: { disabled: boolean }) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [mismatch, setMismatch] = useState(false)
  const confirmInput = useRef<HTMLInputElement>(null)
  const newPasswordInput = useRef<HTMLInputElement>(null)
  const pending = useRef<AbortController | null>(null)
  const reportError = useFormErrorToast()
  useEffect(() => () => pending.current?.abort(), [])

  const changeOpen = (next: boolean) => {
    if (pending.current) return
    setOpen(next)
    if (!next) {
      setCurrentPassword('')
      setNewPassword('')
      setConfirmation('')
      setPasswordError('')
      setMismatch(false)
      reportError('')
    }
  }

  const updatePassword = async () => {
    if (pending.current || disabled) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    reportError('')
    try {
      await api('/api/account/password', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword: confirmation }),
      })
      if (!controller.signal.aborted) {
        window.location.replace('/login')
      }
    } catch (cause) {
      if (!controller.signal.aborted)
        reportError(cause instanceof Error ? cause.message : '操作失败，请重试。')
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setBusy(false)
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1.5">
          <h2 className="text-sm font-medium">{t('密码')}</h2>
        </div>
        <DialogTrigger disabled={disabled} render={<Button type="button" variant="outline" />}>
          {t('修改密码')}
        </DialogTrigger>
      </div>
      <DialogContent
        showCloseButton={!busy}
        className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-md"
      >
        <form
          noValidate
          className="grid gap-5"
          aria-busy={busy}
          onSubmit={(event) => {
            event.preventDefault()
            if (busy || disabled || !currentPassword || !newPassword || !confirmation) return
            reportError('')
            if (newPassword !== confirmation) {
              setPasswordError('')
              setMismatch(true)
              reportError('两次输入的密码不一致。')
              confirmInput.current?.focus()
              return
            }
            setMismatch(false)
            const validation = newPasswordSchema.safeParse(newPassword)
            if (!validation.success) {
              const problem = validation.error.issues[0]!.message
              setPasswordError(problem)
              reportError(problem)
              newPasswordInput.current?.focus()
              return
            }
            setPasswordError('')
            void updatePassword()
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('修改密码')}</DialogTitle>
            <DialogDescription>{t('修改后需要使用新密码重新登录。')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="current-password">{t('当前密码')}</Label>
            <Input
              id="current-password"
              type="password"
              autoComplete="current-password"
              required
              maxLength={128}
              disabled={busy}
              value={currentPassword}
              onChange={(event) => {
                setCurrentPassword(event.target.value)
                reportError('')
              }}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="new-password">{t('新密码')}</Label>
            <Input
              ref={newPasswordInput}
              id="new-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              disabled={busy}
              value={newPassword}
              onChange={(event) => {
                setNewPassword(event.target.value)
                setPasswordError('')
                setMismatch(false)
                reportError('')
              }}
              aria-invalid={Boolean(passwordError) || undefined}
              aria-describedby={
                passwordError ? 'password-length password-error' : 'password-length'
              }
            />
            <p id="password-length" className="text-muted-foreground text-sm">
              {t(PASSWORD_REQUIREMENTS)}
            </p>
            {passwordError && (
              <span id="password-error" className="sr-only">
                {t(passwordError)}
              </span>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="confirm-new-password">{t('确认新密码')}</Label>
            <Input
              ref={confirmInput}
              id="confirm-new-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              disabled={busy}
              value={confirmation}
              onChange={(event) => {
                setConfirmation(event.target.value)
                setMismatch(false)
                reportError('')
              }}
              aria-invalid={mismatch}
              aria-describedby={mismatch ? 'password-mismatch' : undefined}
            />
            {mismatch && (
              <span id="password-mismatch" className="sr-only">
                {t('两次输入的密码不一致。')}
              </span>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => changeOpen(false)}
            >
              {t('取消')}
            </Button>
            <Button
              type="submit"
              disabled={disabled || busy || !currentPassword || !newPassword || !confirmation}
            >
              {busy ? t('正在修改…') : t('更新密码')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
