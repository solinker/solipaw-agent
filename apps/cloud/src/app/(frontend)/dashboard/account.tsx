'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { AppWindow, LogOut } from 'lucide-react'
import { Button, buttonVariants } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { useErrorToast } from '@/hooks/use-error-toast'
import { useLocale } from '@/i18n/locale-provider'
import { api } from '@/lib/api-client'
import { useOpenDesktop } from '../(auth)/_components/open-desktop'
import { PasswordChangeDialog } from './password-change-dialog'

export function DashboardActions() {
  const { t } = useLocale()
  const { open, busy, error } = useOpenDesktop()
  const [leaving, setLeaving] = useState(false)
  const [failure, setFailure] = useState('')
  useErrorToast(failure || error)

  async function signOut() {
    setLeaving(true)
    try {
      await api('/api/users/logout', { method: 'POST' })
      window.location.replace('/login')
    } catch (cause) {
      setLeaving(false)
      setFailure(cause instanceof Error ? cause.message : '退出登录失败，请重试。')
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => void open()} disabled={busy || leaving}>
        <AppWindow aria-hidden />{t(busy ? '正在打开应用…' : '打开桌面端')}
      </Button>
      <Button onClick={() => void signOut()} variant="outline" disabled={leaving || busy}>
        <LogOut aria-hidden />{t('退出登录')}
      </Button>
    </div>
  )
}

export function AccountProfile({ email, name, hasLocalPassword }: {
  email: string
  name: string
  hasLocalPassword: boolean
}) {
  const { t } = useLocale()
  const [value, setValue] = useState(name)
  const [current, setCurrent] = useState(name)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [failure, setFailure] = useState('')
  const canSave = Boolean(value.trim() && value.trim() !== current && !saving)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!canSave) return
    setSaving(true)
    try {
      const result = await api<{ user: { name: string } }>('/api/account/settings', {
        method: 'PATCH',
        body: JSON.stringify({ name: value.trim() }),
      })
      setValue(result.user.name)
      setCurrent(result.user.name)
      setMessage('已保存')
      setFailure('')
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : '保存失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="text-sm">
        <span className="text-muted-foreground">{t('邮箱')}</span>
        <p className="mt-1 font-medium wrap-anywhere">{email}</p>
      </div>
      <form className="space-y-2" onSubmit={save}>
        <Label htmlFor="profile-name">{t('显示名称')}</Label>
        <div className="flex gap-2">
          <Input id="profile-name" value={value} required maxLength={80} disabled={saving} autoComplete="name"
            onChange={event => { setValue(event.target.value); setMessage(''); setFailure('') }} />
          <Button type="submit" variant="outline" disabled={!canSave}>{t(saving ? '正在保存…' : '保存')}</Button>
        </div>
        {message && <p role="status" className="text-success text-xs">{t(message)}</p>}
        {failure && <p role="alert" className="text-destructive text-xs">{t(failure)}</p>}
      </form>
      <div className="mt-auto border-t pt-4">
        {hasLocalPassword ? <PasswordChangeDialog disabled={saving} /> : (
          <Link className={buttonVariants({ variant: 'outline' })} href="/forgot-password">{t('设置登录密码')}</Link>
        )}
      </div>
    </>
  )
}
