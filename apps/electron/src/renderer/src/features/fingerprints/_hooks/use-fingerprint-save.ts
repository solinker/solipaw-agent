import { useEffect, useRef, useState } from 'react'
import type { FingerprintCookieChange, FingerprintProfile } from '@solipaw/contracts'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'

export function useFingerprintSave({
  state,
  originalSeed,
  onSaved,
  onClose,
}: {
  state: BrowserSettingsState
  originalSeed: string | undefined
  onSaved: (profile: FingerprintProfile) => void
  onClose: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function save(
    input: FingerprintProfile,
    proxyPassword?: string,
    cookies?: FingerprintCookieChange
  ) {
    if (pending.current || state.busy || !state.available) return
    pending.current = true
    setSaving(true)
    setError('')
    try {
      if (!mounted.current) return
      const result = await state.command({
        action: 'saveFingerprint',
        profile: input,
        ...(originalSeed && originalSeed !== input.config.seed && { preserveSession: true as const }),
        ...(proxyPassword && { proxyPassword }),
        ...(cookies && { cookies }),
      })
      if (!result || !mounted.current) return
      const profile = result.fingerprint?.profile
      if (!profile) throw new Error('未能确认保存结果，请刷新配置列表')
      onSaved(profile)
      if (mounted.current) onClose()
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : '保存配置失败，请重试')
    } finally {
      pending.current = false
      if (mounted.current) setSaving(false)
    }
  }

  return { saving, error, setError, save }
}
