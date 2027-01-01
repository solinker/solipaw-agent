'use client'

import { useState } from 'react'
import { api } from '@/lib/api-client'
import { useLocale } from '@/i18n/locale-provider'
import { Button } from '@solipaw/ui/components/button'
import { useErrorToast } from '@/hooks/use-error-toast'
import { AuthPanel } from './auth-panel'

export function GoogleVerifyEmail({ id, token }: { id: string; token: string }) {
  const { t } = useLocale()
  const [busy, setBusy] = useState(false)
  const [verified, setVerified] = useState(false)
  const [error, setError] = useState('')
  useErrorToast(error)
  return (
    <AuthPanel titleId="google-email-title" title={t(verified ? '邮箱已验证' : '验证邮箱')}>
      <div className="space-y-4">
        {verified ? (
          <p role="status" className="text-sm">
            {t('请返回发起 Google 登录的浏览器，登录将自动完成。')}
          </p>
        ) : (
          <Button
            className="w-full"
            disabled={busy}
            onClick={async () => {
              if (busy) return
              setError('')
              setBusy(true)
              try {
                await api('/api/account/google/verify', {
                  auth: 'public',
                  method: 'POST',
                  body: JSON.stringify({ id, token }),
                })
                setVerified(true)
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : '请求失败，请重试。')
              } finally {
                setBusy(false)
              }
            }}
          >
            {t('验证邮箱')}
          </Button>
        )}
      </div>
    </AuthPanel>
  )
}
