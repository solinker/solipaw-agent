'use client'

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import { Button } from '@solipaw/ui/components/button'
import { useErrorToast } from '@/hooks/use-error-toast'
import { Spinner } from '@solipaw/ui/components/spinner'
import { api } from '@/lib/api-client'
import { useLocale } from '@/i18n/locale-provider'

export function GoogleAuthButton({
  disabled = false,
  onBusyChange,
  onBeforeStart,
  startRef,
}: {
  disabled?: boolean
  onBusyChange?: (busy: boolean) => void
  onBeforeStart?: () => boolean
  startRef?: MutableRefObject<(() => void) | null>
}) {
  const { t } = useLocale()
  const [error, setError] = useState<string | null>(null)
  useErrorToast(error ?? '')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const run = useCallback(async () => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(null)
    onBusyChange?.(true)
    try {
      const result = await api<{ authorizeURL: string }>('/api/account/google/start', {
        auth: 'public',
        method: 'POST',
        body: '{}',
      })
      const url = new URL(result.authorizeURL)
      if (url.origin !== window.location.origin || url.pathname !== '/api/account/google/authorize')
        throw new Error('登录地址无效')
      window.location.assign(url.href)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Google 登录失败，请重试。')
      onBusyChange?.(false)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }, [onBusyChange])

  useEffect(() => {
    if (!startRef) return
    startRef.current = () => {
      void run()
    }
    return () => {
      startRef.current = null
    }
  }, [run, startRef])
  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant="outline"
        className="google-signin-button relative min-h-11 w-full border-[#747775] bg-white px-[42px] text-center text-sm font-medium whitespace-normal text-[#1F1F1F] hover:bg-[#F2F2F2] dark:border-[#8E918F]/60 dark:bg-[#131314] dark:text-[#E3E3E3] dark:hover:bg-[#1f1f21]"
        disabled={disabled || busy}
        onClick={() => {
          if (onBeforeStart && !onBeforeStart()) return
          void run()
        }}
      >
        {busy ? (
          <Spinner />
        ) : (
          <span
            aria-hidden="true"
            className="absolute left-3 size-5 shrink-0 bg-[url('/brand/google-g.png')] bg-contain bg-center bg-no-repeat"
          />
        )}
        {t('使用 Google 继续')}
      </Button>
    </div>
  )
}
