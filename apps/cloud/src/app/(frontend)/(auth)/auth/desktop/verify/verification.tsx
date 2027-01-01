'use client'

import { useState } from 'react'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { api } from '@/lib/api-client'
import { useLocale } from '@/i18n/locale-provider'
import { AuthPanel } from '../../../_components/auth-panel'
import { isHumanCheckRejection, useHumanCheck, type HumanCheckConfig } from '../../../_components/human-check'
import { ReturnToDesktopActions } from '../../../_components/open-desktop'

export function DesktopVerification({ id, link, config }: { id: string; link: boolean; config: HumanCheckConfig }) {
  const { t } = useLocale()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const check = useHumanCheck({ config: link || done ? undefined : config })
  async function send(captchaVerifyParam?: string) {
    setBusy(true)
    setError('')
    try {
      await api('/api/account/email-code/confirm', {
        method: 'POST', auth: 'public', body: JSON.stringify({ id, ...(link ? { code } : { captchaVerifyParam }) }),
      })
      setDone(true)
    } catch (cause) {
      if (isHumanCheckRejection(cause)) return false
      setError(cause instanceof Error ? cause.message : '授权失败')
    } finally {
      setBusy(false)
    }
    return true
  }
  if (done) return <AuthPanel titleId="desktop-confirm" title={t('已授权桌面端')}><ReturnToDesktopActions /></AuthPanel>
  return (
    <AuthPanel
      titleId="desktop-confirm"
      title={t(link ? '关联 GitHub 账号' : '完成注册')}
      description={t(link
        ? '你的主邮箱已注册巧狸。请输入邮箱验证码，确认关联此 GitHub 账号。'
        : '请完成安全验证，在你的桌面端创建账号。')}
    >
      <form className="space-y-4" onSubmit={event => { event.preventDefault(); check.run(send) }}>
        {link && <Input aria-label={t('验证码')} autoComplete="one-time-code" inputMode="numeric"
          value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />}
        {check.element}
        {error && <p role="alert" className="text-destructive text-sm">{t(error)}</p>}
        <Button className="w-full" type="submit" disabled={busy || check.blocked || check.waiting || (link && code.length !== 6)}>
          {t('确认并继续')}
        </Button>
      </form>
    </AuthPanel>
  )
}
