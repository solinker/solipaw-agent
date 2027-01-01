import { Settings2Icon } from 'lucide-react'
import { useId, useMemo, useRef, useState, type ClipboardEvent } from 'react'
import {
  fingerprintProxyServerSchema,
  isNativeProxyType,
  nativeProxyTypes,
  parseProxyText,
  proxyPoolGroupSchema,
  proxyPoolTypeLabels,
  type NativeProxyType,
  type ProxyPoolEntry,
  type ProxyPoolSource,
} from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { FieldError } from '@solipaw/ui/components/field'
import { Input } from '@solipaw/ui/components/input'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { SheetFooter, SheetHeader, SheetTitle } from '@solipaw/ui/components/sheet'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@solipaw/ui/components/tabs'
import { EditorSheetContent, GuardedSheet } from '@/components/secondary-panel'
import { SheetSection } from '@/components/sheet-section'
import { useLocale } from '@/i18n/locale-provider'
import { useWorkspace } from '@/providers/desktop-provider'
import { useCore } from '@/providers/desktop-provider'
import { proxyStatus, splitServer, upstreamCandidates } from '../_lib/proxy-pool-view'
import { ChainForm } from './proxy-chain-form'
import { ProxyCheckSettingsDialog } from './proxy-check-settings-dialog'
import {
  CheckSummary, defaultProxyPorts, errorText, groupValue, GroupInput, PoolProxySelect, Row, Segmented, useReportFormState, type ProxyFormState, type CheckLine,
} from './proxy-form-parts'
import { SubscriptionForm } from './proxy-subscription-form'

const modeOptions = nativeProxyTypes.map((type) => ({ value: type, label: proxyPoolTypeLabels[type] }))
type Fields = {
  name: string; group: string; mode: NativeProxyType; host: string; port: string; username: string; password: string
  remark: string; upstreamId: string | null
}
function fieldsOf(entry: ProxyPoolEntry | undefined, group: string): Fields {
  const native = entry ? isNativeProxyType(entry.type) : false
  const match = entry && native ? /^([a-z0-9]+):\/\/(\[[^\]]*\]|[^:/]*):(\d+)/i.exec(entry.server) : null
  return {
    name: entry?.name ?? '',
    group: entry ? (entry.group ?? '') : group,
    mode: entry && native ? (entry.type as NativeProxyType) : 'socks5',
    host: match?.[2] ?? '',
    port: match?.[3] ?? '',
    username: entry?.username ?? '',
    password: '',
    remark: entry?.remark ?? '',
    upstreamId: entry?.upstreamId ?? null,
  }
}
const savedLine = (entry: ProxyPoolEntry): CheckLine | null => {
  const status = proxyStatus(entry, Date.now())
  if (status === 'unchecked' && !entry.exit && !entry.quality) return null
  return {
    ...(status !== 'unchecked' && { ok: status === 'ok' }),
    ...(entry.check?.latencyMs !== undefined && { latencyMs: entry.check.latencyMs }),
    ...(entry.check?.error && { error: entry.check.error }),
    ...(entry.exit && { exit: entry.exit }),
    ...(entry.quality && { quality: entry.quality }),
  }
}

type DraftConnection = { kind: 'native'; server: string; username?: string; password?: string } | { kind: 'node' }

/**
 * 单个添加 / 修改：协议（HTTP / HTTPS / SOCKS4 / SOCKS5）、地址端口、账号密码，地址填好后端口旁的“测试”测填着的连接
 * （连同前置代理，不保存）。节点（分享链接、Clash）走“订阅导入”；修改订阅里来的节点时连接只读，能改名称、分组、前置代理。
 */
function ProxyForm({ entry, entries, groups, defaultGroup, onSaved, onCancel, onStateChange }: {
  entry?: ProxyPoolEntry | undefined; entries: readonly ProxyPoolEntry[]; groups: readonly string[]; defaultGroup: string
  onSaved(entry: ProxyPoolEntry): void; onCancel(): void; onStateChange(state: ProxyFormState): void
}) {
  const workspace = useWorkspace()
  const { client } = useCore()
  const { t } = useLocale()
  const id = useId()
  const [testing, setTesting] = useState(false)
  const [notice, setNotice] = useState('')
  const [draft, setDraft] = useState<{ key: string; result: CheckLine } | null>(null)
  const [initial] = useState(() => fieldsOf(entry, defaultGroup))
  const [fields, setFields] = useState(initial)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const dirty = (Object.keys(initial) as (keyof Fields)[]).some((key) => fields[key] !== initial[key])
  useReportFormState(dirty, saving, onStateChange)
  const set = (patch: Partial<Fields>) => {
    setFields((current) => ({ ...current, ...patch }))
    setError('')
    setNotice('')
  }
  /** 修改订阅里来的节点：连接只读。 */
  const savedNode = Boolean(entry && !isNativeProxyType(entry.type))
  const accountless = fields.mode === 'socks4'
  const keepsPassword = Boolean(entry?.credentialId) && !savedNode && fields.username.trim() === entry?.username
  const address = `${fields.mode}://${fields.host.trim()}:${fields.port || defaultProxyPorts[fields.mode]}`
  const account = accountless ? '' : fields.username.trim()
  const testKey = savedNode ? `node\n${fields.upstreamId}` : `${address}\n${account}\n${fields.password}\n${fields.upstreamId}`
  const addressReady = savedNode || (Boolean(fields.host.trim()) && fingerprintProxyServerSchema.safeParse(address).success)
  const changed = Boolean(entry) && (fields.upstreamId !== (entry?.upstreamId ?? null) ||
    (!savedNode && (address !== entry?.server || account !== (entry?.username ?? '') || Boolean(fields.password))))
  const line = draft?.key === testKey ? draft.result : entry && !changed ? savedLine(entry) : null
  const candidates = useMemo(() => upstreamCandidates(entries, entry ? [entry.id] : []), [entries, entry])

  /** 要保存或测试的连接；不完整时返回要提示的话。 */
  const connection = (): DraftConnection | string => {
    if (savedNode) return { kind: 'node' }
    if (!addressReady) return '请输入有效的代理地址'
    if (account && !fields.password && !keepsPassword) return '请填写代理密码'
    return { kind: 'native', server: address, ...(account && { username: account }), ...(account && fields.password && { password: fields.password }) }
  }
  const test = async () => {
    if (!client || testing) return
    const target = connection()
    if (typeof target === 'string') return setNotice(target)
    setTesting(true)
    setNotice('')
    try {
      const result = await client.browsers.testPoolProxy({ ...(entry && { id: entry.id }), upstreamId: fields.upstreamId, connection: target })
      setDraft({ key: testKey, result })
    } catch (cause) {
      setDraft({ key: testKey, result: { ok: false, error: errorText(cause) } })
    } finally {
      setTesting(false)
    }
  }
  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = parseProxyText(event.clipboardData.getData('text').trim())
    if (!pasted) return
    event.preventDefault()
    set({
      ...(pasted.scheme && { mode: pasted.scheme }),
      host: pasted.host,
      port: pasted.port,
      ...(pasted.username !== undefined && { username: pasted.username }),
      ...(pasted.password !== undefined && { password: pasted.password }),
    })
  }
  const submit = async () => {
    const target = connection()
    if (typeof target === 'string') return setError(target)
    const group = proxyPoolGroupSchema.safeParse(fields.group)
    if (fields.group.trim() && !group.success) return setError(group.error.issues[0]?.message ?? '分组名无效')
    const name = fields.name.trim()
    const credentialId = entry?.credentialId
    setSaving(true)
    try {
      onSaved(await workspace.proxyPool.save({
        ...(entry && { id: entry.id }),
        ...(name && { name }),
        group: groupValue(fields.group),
        connection: target.kind === 'native'
          ? { ...target, ...(target.username && !target.password && keepsPassword && credentialId && { credentialId }) }
          : { kind: 'node', ...(credentialId && { credentialId }) },
        upstreamId: fields.upstreamId,
        ...(fields.remark.trim() && { remark: fields.remark.trim() }),
      }))
    } catch (cause) {
      setError(errorText(cause))
      setSaving(false)
    }
  }
  const testButton = (
    <Button type="button" variant="outline" className="shrink-0" aria-busy={testing} disabled={saving || testing || !client || !addressReady}
      title={addressReady ? undefined : t('填好地址后才能测试')} onClick={() => void test()}>
      {testing && <Spinner />}{t('测试')}
    </Button>
  )
  const current = entry ? splitServer(entry.server) : null
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => {
      event.preventDefault()
      void submit()
    }}>
      <ScrollArea className="min-h-0 flex-1" contentClassName="space-y-5 px-4 py-4 sm:px-6">
        <SheetSection title={t('连接')}>
          {savedNode ? (
            <Row label="节点">
              <div className="flex items-center gap-2">
                <p className="bg-muted/50 min-w-0 flex-1 truncate rounded-md px-2.5 py-1.5 font-mono text-sm">
                  {current && `${current.scheme} ${current.address}`}
                </p>
                {testButton}
              </div>
              <p className="text-muted-foreground text-xs">{t('节点的连接来自订阅，随订阅更新。')}</p>
            </Row>
          ) : (
            <>
              <Row label="协议">
                <Segmented label="协议" value={fields.mode} options={modeOptions} disabled={saving} onChange={(mode) => set({ mode })} />
              </Row>
              <Row label="代理地址" htmlFor={`${id}-host`}>
                <div className="flex items-center gap-2">
                  <Input id={`${id}-host`} className="min-w-0 flex-1" value={fields.host} autoComplete="off" disabled={saving}
                    placeholder={t('主机地址')} title={t('粘贴整串会自动拆分')}
                    onPaste={paste} onChange={(event) => set({ host: event.target.value })} />
                  <Input aria-label={t('端口')} className="w-24 shrink-0" value={fields.port} inputMode="numeric" autoComplete="off"
                    disabled={saving} placeholder={defaultProxyPorts[fields.mode]} title={t('留空用默认端口')} onChange={(event) => set({ port: event.target.value.replace(/\D/g, '').slice(0, 5) })} />
                  {testButton}
                </div>
              </Row>
              {!accountless && (
                <>
                  <Row label="账号" htmlFor={`${id}-username`}>
                    <Input id={`${id}-username`} value={fields.username} autoComplete="off" disabled={saving}
                      placeholder={t('没有账号时留空')} onChange={(event) => set({ username: event.target.value })} />
                  </Row>
                  <Row label="密码" htmlFor={`${id}-password`}>
                    <Input id={`${id}-password`} type="password" autoComplete="new-password" value={fields.password}
                      disabled={saving || !fields.username.trim()} placeholder={keepsPassword ? t('留空沿用已保存的') : undefined}
                      onChange={(event) => set({ password: event.target.value })} />
                  </Row>
                </>
              )}
            </>
          )}
          {(line || notice) && <CheckSummary line={line} notice={notice} />}
        </SheetSection>
        <SheetSection title={t('链式代理')}>
          <Row label="前置代理" htmlFor={`${id}-upstream`}>
            <PoolProxySelect id={`${id}-upstream`} value={fields.upstreamId} entries={candidates} noneLabel="不使用" disabled={saving}
              onChange={(upstreamId) => set({ upstreamId })} />
            <p className="text-muted-foreground text-xs">
              {t('浏览器先连前置代理，再经它连这个代理，出口是这个代理。例如前置选本机的 VPN，这里填住宅代理。')}
            </p>
          </Row>
        </SheetSection>
        <SheetSection title={t('信息')}>
          <Row label="名称" htmlFor={`${id}-name`}>
            <Input id={`${id}-name`} value={fields.name} maxLength={100} autoComplete="off" disabled={saving}
              placeholder={t('默认用地址')} onChange={(event) => set({ name: event.target.value })} />
          </Row>
          <Row label="分组" htmlFor={`${id}-group`}>
            <GroupInput id={`${id}-group`} value={fields.group} groups={groups} disabled={saving} onChange={(group) => set({ group })} />
          </Row>
          <Row label="备注" htmlFor={`${id}-remark`}>
            <Input id={`${id}-remark`} value={fields.remark} maxLength={500} autoComplete="off" disabled={saving}
              placeholder={t('选填')} onChange={(event) => set({ remark: event.target.value })} />
          </Row>
        </SheetSection>
        {error && <FieldError className="text-xs">{t(error)}</FieldError>}
      </ScrollArea>
      <SheetFooter className="border-t sm:flex-row-reverse">
        <Button type="submit" disabled={saving}>{saving && <Spinner />}{t('保存')}</Button>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>{t('取消')}</Button>
      </SheetFooter>
    </form>
  )
}

/**
 * 代理的新建/修改：和配置编辑器、任务抽屉同一套，从右侧悬浮抽屉滑出，列表留在后面。新建时三个页签：单个添加、订阅导入
 * （拉取订阅或粘贴 YAML / 分享链接 / 代理列表，勾选后导入，并管理已保存的订阅）、链式代理。关闭（取消、点遮罩、Esc、
 * 关闭键）有未保存改动时先确认；保存或导入成功时先收起抽屉，动画播完才把结果交给列表。
 */
export function ProxyEditDialog({ entry, entries, groups, sources, defaultGroup = '', onSaved, onImported, onSourcesChanged, onClose }: {
  entry?: ProxyPoolEntry | undefined
  entries: readonly ProxyPoolEntry[]
  groups: readonly string[]
  sources: readonly ProxyPoolSource[]
  defaultGroup?: string
  onSaved(entry: ProxyPoolEntry): void
  onImported(result: { added: number; skipped: number }): void
  onSourcesChanged(): Promise<void> | void
  onClose(): void
}) {
  const { t } = useLocale()
  const [{ dirty, saving }, setFormState] = useState<ProxyFormState>({ dirty: false, saving: false })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const after = useRef<(() => void) | null>(null)
  return (
    <GuardedSheet dirty={dirty} locked={saving} onClose={() => (after.current ?? onClose)()}>
      {({ close, requestClose }) => {
        const finish = (done: () => void) => {
          after.current = done
          close()
        }
        const form = (
          <ProxyForm entry={entry} entries={entries} groups={groups} defaultGroup={defaultGroup} onStateChange={setFormState} onCancel={requestClose}
            onSaved={(saved) => finish(() => onSaved(saved))} />
        )
        return (
          <EditorSheetContent width="40rem" showCloseButton={!saving}>
            <SheetHeader className="flex-row items-center justify-between border-b py-3 pr-12">
              <SheetTitle>{entry ? t('修改代理') : t('添加代理')}</SheetTitle>
              <Button type="button" size="sm" variant="ghost" aria-haspopup="dialog" aria-expanded={settingsOpen}
                disabled={saving} onClick={() => setSettingsOpen(true)}>
                <Settings2Icon />{t('检测设置')}
              </Button>
            </SheetHeader>
            {settingsOpen && <ProxyCheckSettingsDialog secondary onClose={() => setSettingsOpen(false)} />}
            {entry ? form : (
              <Tabs defaultValue="single" className="flex min-h-0 flex-1 flex-col gap-0">
                <div className="border-b px-4 py-2.5 sm:px-6">
                  <TabsList>
                    <TabsTrigger disabled={saving} value="single">{t('单个添加')}</TabsTrigger>
                    <TabsTrigger disabled={saving} value="subscription">{t('订阅导入')}</TabsTrigger>
                    <TabsTrigger disabled={saving} value="chain">{t('链式代理')}</TabsTrigger>
                  </TabsList>
                </div>
                <TabsContent value="single" className="flex min-h-0 flex-1 flex-col">{form}</TabsContent>
                <TabsContent value="subscription" className="flex min-h-0 flex-1 flex-col">
                  <SubscriptionForm entries={entries} groups={groups} sources={sources} defaultGroup={defaultGroup} onStateChange={setFormState}
                    onCancel={requestClose} onSourcesChanged={onSourcesChanged} onImported={(result) => finish(() => onImported(result))} />
                </TabsContent>
                <TabsContent value="chain" className="flex min-h-0 flex-1 flex-col">
                  <ChainForm entries={entries} groups={groups} defaultGroup={defaultGroup} onStateChange={setFormState} onCancel={requestClose}
                    onSaved={(saved) => finish(() => onSaved(saved))} />
                </TabsContent>
              </Tabs>
            )}
          </EditorSheetContent>
        )
      }}
    </GuardedSheet>
  )
}
