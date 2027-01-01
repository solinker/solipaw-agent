'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, RequestError } from '@/lib/api-client'
import { remainingWaitSeconds, retryAfterDeadline } from '../_lib/auth-rate-limit'

interface EmailVerificationStatus {
  email: string
  status: 'pending' | 'verified'
  authenticated: boolean
  retryAfterSeconds: number
  emailSent: boolean
}

const endpoint = '/api/account/email-verification'

export function useEmailVerification(returnPath = '/dashboard') {
  const [status, setStatus] = useState<EmailVerificationStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [remaining, setRemaining] = useState(0)
  const [unavailable, setUnavailable] = useState(false)
  const [watching, setWatching] = useState(false)
  const request = useRef<AbortController | null>(null)
  const deadline = useRef(0)
  const pending = status?.status === 'pending'

  const refresh = useCallback(async (action: 'poll' | 'check' | 'resend' = 'poll') => {
    const resend = action === 'resend'
    if (request.current || (resend && Date.now() < deadline.current)) return
    let navigating = false
    const controller = new AbortController()
    request.current = controller
    // 只为手动操作重新提示相同的失败，后台轮询不重复打扰。
    if (action !== 'poll') setError('')
    if (resend) setBusy(true)
    try {
      const next = await api<EmailVerificationStatus>(`${endpoint}/${resend ? 'resend' : 'status'}`, {
        auth: 'public',
        method: resend ? 'POST' : 'GET',
        ...(resend ? { body: '{}' } : {}),
        signal: controller.signal,
        timeoutMs: 20_000,
      })
      if (controller.signal.aborted) return
      if (next.authenticated) {
        window.location.replace(returnPath)
        navigating = true
        return
      }
      setStatus(next)
      setUnavailable(false)
      setError('')
      deadline.current = retryAfterDeadline(next.retryAfterSeconds, Date.now())
      setRemaining(remainingWaitSeconds(deadline.current, Date.now()))
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof RequestError && cause.status === 429) {
        deadline.current = retryAfterDeadline(cause.retryAfterSeconds, Date.now())
        setRemaining(remainingWaitSeconds(deadline.current, Date.now()))
      }
      if (cause instanceof RequestError && cause.status === 401) setUnavailable(true)
      setError(cause instanceof Error ? cause.message : '请求失败，请重试。')
    } finally {
      if (!controller.signal.aborted && !navigating) {
        request.current = null
        setLoading(false)
        setBusy(false)
      }
    }
  }, [returnPath])

  useEffect(() => {
    void refresh()
    return () => { request.current?.abort(); request.current = null }
  }, [refresh])

  useEffect(() => {
    if (!pending || unavailable) return
    // Pause checks in hidden tabs and stop automatic polling after ten minutes.
    const until = Date.now() + 10 * 60_000
    setWatching(true)
    const check = () => {
      if (Date.now() >= until) setWatching(false)
      else if (document.visibilityState === 'visible') void refresh()
    }
    const timer = window.setInterval(check, 5000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      setWatching(false)
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [pending, unavailable, refresh])

  useEffect(() => {
    const timer = window.setInterval(() => setRemaining(remainingWaitSeconds(deadline.current, Date.now())), 1000)
    return () => window.clearInterval(timer)
  }, [])

  return { status, loading, busy, error, remaining, unavailable, watching, refresh }
}
