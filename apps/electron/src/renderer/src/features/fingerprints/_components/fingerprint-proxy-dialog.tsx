import { useEffect, useMemo, useRef, useState } from 'react'
import { TriangleAlertIcon } from 'lucide-react'
import {
  fingerprintProfileSchema,
  type FingerprintProfile,
  type ProxyPoolRef,
  fieldId,
  issuesByPath,
  openIssues,
  setIn,
  webrtcProxyNeed,
  type CheckedFields,
} from '@solipaw/contracts'
import { Alert, AlertDescription } from '@solipaw/ui/components/alert'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@solipaw/ui/components/dialog'
import { Spinner } from '@solipaw/ui/components/spinner'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'
import { ErrorToast, errorToast } from '@/hooks/use-error-toast'
import { commonProxy, proxyFor, type BatchFailure } from '../_lib/fingerprint-batch'
import type { ProxyDraft } from './proxy-fieldset'
import { useProxyPool } from '../../_hooks/use-proxy-pool'
import { proxySelectionProblem } from '../_lib/proxy-selection'
import { ProxySourceFields } from './proxy-source-fields'

/** 配置的 WebRTC 要求代理时，去掉代理或换掉 SOCKS5 会被拒：弹窗里改不了 WebRTC，先写出来。 */
const webrtcNeeds = {
  proxy: ['WebRTC 替换和代理 UDP 需要先配置代理', '其中 {count} 个配置的 WebRTC 是替换或代理 UDP，需要代理'],
  socks5: ['WebRTC 代理 UDP 需要 SOCKS5 代理', '其中 {count} 个配置的 WebRTC 是代理 UDP，需要 SOCKS5 代理'],
} as const

/**
 * 只改代理：单个或批量配置修改代理。复用 `ProxySourceFields`，展示目标配置胶囊与 WebRTC 冲突提示。
 */
export function FingerprintProxyDialog({
  profiles,
  running,
  state,
  onClose,
  onDone,
}: {
  profiles: readonly FingerprintProfile[]
  running: ReadonlySet<string>
  state: BrowserSettingsState
  onClose: () => void
  onDone: (saved: FingerprintProfile[], failed: BatchFailure[]) => void
}) {
  const { t } = useLocale()
  const single = profiles.length === 1 ? profiles[0] : undefined
  const common = useMemo(() => commonProxy(profiles.map((item) => item.config.proxy)), [profiles])
  const [proxy, setProxy] = useState<ProxyDraft | undefined>(common?.proxy)
  const samePool = useMemo(() => {
    const key = (profile: FingerprintProfile) => JSON.stringify(profile.proxyPool ?? null)
    return profiles.every((profile) => key(profile) === key(profiles[0]!))
  }, [profiles])
  const [pool, setPool] = useState<ProxyPoolRef | undefined>(samePool ? profiles[0]?.proxyPool : undefined)
  const runningCount = profiles.filter((item) => running.has(item.id)).length
  const proxies = useProxyPool()
  const poolError = proxySelectionProblem(pool, proxies)
  const [password, setPassword] = useState('')
  const [touched, setTouched] = useState(false)
  const [checked, setChecked] = useState<CheckedFields | null>(null)
  const [saving, setSaving] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const values = useMemo(
    () => setIn({ proxy }, 'proxy.password', password || undefined),
    [proxy, password]
  )
  const errors = useMemo(() => (checked ? openIssues(checked, values) : {}), [checked, values])
  const other = Object.entries(errors).find(([path]) => !path.startsWith('proxy.'))?.[1]
  const needs = profiles.flatMap((item) => webrtcProxyNeed(item.config.webrtc?.mode, proxy?.server, Boolean(pool)) ?? [])
  const need = needs[0]
  const disabled = saving || !state.available
  const focus = (selector: string) => formRef.current?.querySelector<HTMLElement>(selector)?.focus()
  useEffect(() => {
    const first = Object.keys(checked?.issues ?? {}).find((path) => path.startsWith('proxy.'))
    if (first) focus(`#${fieldId(first)}`)
  }, [checked])
  const submit = async () => {
    if (disabled || state.busy || poolError) return
    if (!touched) return onClose()
    if (need) return focus('#fp-proxy-type')
    const issues: Record<string, string> = {}
    const ready: FingerprintProfile[] = []
    for (const { proxyPool: _pool, ...profile } of profiles) {
      const next = pool ? undefined : proxyFor(profile.config.proxy, proxy, password)
      const parsed = fingerprintProfileSchema.safeParse({
        ...profile,
        ...(pool && { proxyPool: pool }),
        config: setIn(profile.config, 'proxy', next),
      })
      if (next?.username && !next.credentialId && !password) issues['proxy.password'] ??= '请填写代理密码'
      if (parsed.success) ready.push(parsed.data)
      else
        for (const [path, message] of Object.entries(issuesByPath(parsed.error.issues)))
          issues[path] ??= path.startsWith('proxy.') || single ? message : `${profile.name}：${t(message)}`
    }
    if (Object.keys(issues).length) return setChecked({ issues, values })
    setChecked(null)
    setSaving(true)
    const results = await state.commandAll(
      ready.map((profile) => ({
        action: 'saveFingerprint' as const,
        profile,
        ...(profile.config.proxy?.username && password && { proxyPassword: password }),
      }))
    )
    setSaving(false)
    if (!results) return
    const saved: FingerprintProfile[] = []
    const failed: BatchFailure[] = []
    results.forEach((result, index) => {
      const record = result.ok ? result.result.fingerprint : undefined
      if (record) saved.push(record.profile)
      else
        failed.push({
          name: ready[index]!.name,
          message: result.ok ? '未能确认保存结果，请刷新配置列表' : result.error,
        })
    })
    if (saved.length) {
      onDone(saved, failed)
      return onClose()
    }
    const [first] = failed
    toast.add({
      ...errorToast,
      title: t(single ? '代理修改失败' : '{count} 个配置的代理修改失败', { count: failed.length }),
      description: single ? t(first?.message ?? '') : `${first?.name}：${t(first?.message ?? '')}`,
    })
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="truncate">
            {single
              ? `${t('修改代理')} · ${single.name}`
              : t('修改 {count} 个配置的代理', { count: profiles.length })}
          </DialogTitle>
        </DialogHeader>
        <form
          ref={formRef}
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          {profiles.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {profiles.slice(0, 4).map((profile) => (
                <Badge key={profile.id} variant="secondary" className="max-w-44 truncate font-normal">
                  {profile.name}
                </Badge>
              ))}
              {profiles.length > 4 && (
                <span className="text-muted-foreground text-xs">{t('等 {count} 个', { count: profiles.length })}</span>
              )}
              {(!common || !samePool) && (
                <span className="text-muted-foreground ml-auto text-xs">{t('这些配置的代理各不相同')}</span>
              )}
            </div>
          )}
          {runningCount > 0 && (
            <p className="text-warning text-xs">{t('其中 {count} 个配置正在运行，重新打开后生效', { count: runningCount })}</p>
          )}
          <ProxySourceFields
            proxies={proxies}
            pool={pool}
            onPool={(next) => {
              setPool(next)
              setTouched(true)
            }}
            value={proxy}
            password={password}
            onChange={(next) => {
              setProxy(next)
              setTouched(true)
            }}
            onPassword={(next) => {
              setPassword(next)
              setTouched(true)
            }}
            state={state}
            fingerprintId={profiles[0]?.id}
            disabled={disabled}
            errors={errors}
          />
          {need && (
            <Alert className="border-warning/40 bg-warning/10 text-warning py-2.5">
              <TriangleAlertIcon className="size-4" />
              <AlertDescription className="text-warning text-xs">
                {t(webrtcNeeds[need][single ? 0 : 1], { count: needs.length })}
              </AlertDescription>
            </Alert>
          )}
          {other && (
            <ErrorToast message={t(other)} />
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              {t('取消')}
            </Button>
            <Button type="submit" disabled={disabled || state.busy || Boolean(poolError)}>
              {saving && <Spinner />}
              {t('保存')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
