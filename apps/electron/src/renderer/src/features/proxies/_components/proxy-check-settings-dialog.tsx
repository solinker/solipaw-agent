import { useEffect, useId, useState } from 'react'
import { defaultProxyCheckSettings, proxyCheckSettingsSchema, type ProxyCheckSettings } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { FieldError } from '@solipaw/ui/components/field'
import { Input } from '@solipaw/ui/components/input'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Switch } from '@solipaw/ui/components/switch'
import { Textarea } from '@solipaw/ui/components/textarea'
import { toast } from '@solipaw/ui/components/toast'
import { SecondaryPanel } from '@/components/secondary-panel'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from '@/providers/desktop-provider'
import { errorText, Row } from './proxy-form-parts'

type Draft = Omit<ProxyCheckSettings, 'okIntervalMinutes' | 'failedIntervalMinutes' | 'concurrency' | 'timeoutSeconds' | 'targets'> & {
  okIntervalMinutes: string; failedIntervalMinutes: string; concurrency: string; timeoutSeconds: string; targets: string
}
const draftOf = (settings: ProxyCheckSettings): Draft => ({
  ...settings,
  okIntervalMinutes: String(settings.okIntervalMinutes),
  failedIntervalMinutes: String(settings.failedIntervalMinutes),
  concurrency: String(settings.concurrency),
  timeoutSeconds: String(settings.timeoutSeconds),
  targets: settings.targets.join('\n'),
})
const digits = (value: string) => value.replace(/\D/g, '').slice(0, 4)

/**
 * 检测设置（这台电脑，docs/proxy-pool-design.md “检测”）：定时检测和间隔、同时测几个、超时、连通检测地址，查不查出口、
 * IP 质量。存在 core 的本机键值表，每台电脑各自的。
 */
export function ProxyCheckSettingsDialog({ secondary = false, onClose }: { secondary?: boolean; onClose(): void }) {
  const { t } = useLocale()
  const { client } = useCore()
  const id = useId()
  const [initial, setInitial] = useState<Draft | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!client) return
    let active = true
    client.browsers.poolCheckSettings({})
      .then((settings) => {
        if (!active) return
        const loaded = draftOf(settings)
        setInitial(loaded)
        setDraft(loaded)
      })
      .catch((cause: unknown) => { if (active) setError(errorText(cause)) })
    return () => { active = false }
  }, [client])
  const dirty = Boolean(draft && initial && (Object.keys(initial) as (keyof Draft)[]).some((key) => draft[key] !== initial[key]))
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current))
    setError('')
  }
  const save = async (close: () => void) => {
    if (!client || !draft || saving) return
    const parsed = proxyCheckSettingsSchema.safeParse({
      ...draft,
      okIntervalMinutes: Number(draft.okIntervalMinutes),
      failedIntervalMinutes: Number(draft.failedIntervalMinutes),
      concurrency: Number(draft.concurrency),
      timeoutSeconds: Number(draft.timeoutSeconds),
      targets: draft.targets.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
    })
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      const field: Record<string, string> = {
        okIntervalMinutes: '通过后的重测间隔要在 5 到 1440 分钟之间',
        failedIntervalMinutes: '失败后的重测间隔要在 1 到 1440 分钟之间',
        concurrency: '同时检测数要在 1 到 20 之间',
        timeoutSeconds: '超时要在 3 到 60 秒之间',
      }
      return setError(field[String(issue?.path[0])] ?? issue?.message ?? '设置无效')
    }
    setSaving(true)
    try {
      await client.browsers.poolCheckSettings({ settings: parsed.data })
      toast.add({ type: 'success', title: t('检测设置已保存') })
      close()
    } catch (cause) {
      setError(errorText(cause))
      setSaving(false)
    }
  }
  const title = t('检测设置')
  const description = t('只对这台电脑生效。节点和链式代理经本机的代理内核检测。')
  const fields = !draft ? (
    error ? <FieldError className="text-xs">{t(error)}</FieldError> : <Spinner className="mx-auto" />
  ) : (
    <>
      <Row stacked={secondary} label="定时检测">
        <div className="flex min-h-8 items-center gap-3">
          <Switch checked={draft.auto} disabled={saving} aria-label={t('定时检测')} onCheckedChange={(on) => set({ auto: on === true })} />
          <span className="text-muted-foreground text-xs">{t('应用开着时在后台检测到期的代理')}</span>
        </div>
      </Row>
      <Row stacked={secondary} label="重测间隔" htmlFor={`${id}-ok`}>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">{t('通过后（分钟）')}</span>
            <Input id={`${id}-ok`} inputMode="numeric" value={draft.okIntervalMinutes} disabled={saving || !draft.auto}
              onChange={(event) => set({ okIntervalMinutes: digits(event.target.value) })} />
          </label>
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">{t('失败后（分钟）')}</span>
            <Input inputMode="numeric" value={draft.failedIntervalMinutes} disabled={saving || !draft.auto}
              onChange={(event) => set({ failedIntervalMinutes: digits(event.target.value) })} />
          </label>
        </div>
      </Row>
      <Row stacked={secondary} label="并发与超时" htmlFor={`${id}-concurrency`}>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">{t('同时检测（个）')}</span>
            <Input id={`${id}-concurrency`} inputMode="numeric" value={draft.concurrency} disabled={saving}
              onChange={(event) => set({ concurrency: digits(event.target.value) })} />
          </label>
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">{t('连通超时（秒）')}</span>
            <Input inputMode="numeric" value={draft.timeoutSeconds} disabled={saving}
              onChange={(event) => set({ timeoutSeconds: digits(event.target.value) })} />
          </label>
        </div>
      </Row>
      <Row stacked={secondary} label="检测地址" htmlFor={`${id}-targets`}>
        <Textarea id={`${id}-targets`} rows={3} spellCheck={false} value={draft.targets} disabled={saving}
          className="font-mono text-xs" onChange={(event) => set({ targets: event.target.value })} />
        <p className="text-muted-foreground text-xs">{t('每行一个，最多 5 个，同时请求取先回来的；返回 2xx 算通。')}</p>
      </Row>
      <Row stacked={secondary} label="同时查询">
        <div className="grid gap-2 text-sm">
          <label className="flex items-center gap-2">
            <Switch checked={draft.exit} disabled={saving} onCheckedChange={(on) => set({ exit: on === true })} />
            {t('出口 IP 和地区')}
          </label>
          <label className="flex items-center gap-2">
            <Switch checked={draft.quality} disabled={saving} onCheckedChange={(on) => set({ quality: on === true })} />
            {t('IP 质量（欺诈分、住宅或机房）')}
          </label>
          <p className="text-muted-foreground text-xs">{t('IP 质量由第三方（IPPure）经代理查询，会让它知道代理的出口 IP。')}</p>
        </div>
      </Row>
      <FieldError className="text-xs">{error && t(error)}</FieldError>
    </>
  )
  const actions = (cancel: () => void) => (
    <>
      <Button type="button" variant="ghost" className="mr-auto" disabled={saving} onClick={() => setDraft(draftOf(defaultProxyCheckSettings))}>
        {t('恢复默认')}
      </Button>
      <div className="flex gap-2">
        <Button type="button" variant="outline" disabled={saving} onClick={cancel}>{t('取消')}</Button>
        <Button type="submit" disabled={saving}>{saving && <Spinner />}{t('保存')}</Button>
      </div>
    </>
  )
  if (secondary) {
    return (
      <SecondaryPanel title={title} description={description} dirty={dirty} locked={saving} onClose={onClose}
        onSubmit={({ close }) => void save(close)}
        footer={({ requestClose }) => draft && actions(requestClose)}>
        {fields}
      </SecondaryPanel>
    )
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(event) => {
          event.preventDefault()
          void save(onClose)
        }}>
          {fields}
          {draft && <DialogFooter className="sm:justify-between">{actions(onClose)}</DialogFooter>}
        </form>
      </DialogContent>
    </Dialog>
  )
}
