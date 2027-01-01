import { useId, useMemo, useState, type ClipboardEvent, type ReactNode } from 'react'
import { fingerprintProxyServerSchema, parseProxyText, proxyPoolGroupSchema, proxyPoolTypeLabels, type ProxyPoolEntry } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { FieldError } from '@solipaw/ui/components/field'
import { Input } from '@solipaw/ui/components/input'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { SheetFooter } from '@solipaw/ui/components/sheet'
import { Spinner } from '@solipaw/ui/components/spinner'
import { SheetSection } from '@/components/sheet-section'
import { useLocale } from '@/i18n/locale-provider'
import { useWorkspace } from '@/providers/desktop-provider'
import { useCore } from '@/providers/desktop-provider'
import { upstreamCandidates } from '../_lib/proxy-pool-view'
import {
  CheckSummary, defaultProxyPorts, errorText, groupValue, GroupInput, PoolProxySelect, Row, Segmented, useReportFormState, type ProxyFormState, type CheckLine,
} from './proxy-form-parts'

/** 链里每一跳都经 mihomo 串起来：SOCKS4 它不支持，不能进链。 */
const hopTypes = ['http', 'https', 'socks5'] as const
type HopType = (typeof hopTypes)[number]
const hopOptions = hopTypes.map((type) => ({ value: type, label: proxyPoolTypeLabels[type] }))
type Hop = { type: HopType; host: string; port: string; username: string; password: string }
const emptyHop: Hop = { type: 'socks5', host: '', port: '', username: '', password: '' }
type NativeConnection = { kind: 'native'; server: string; username?: string; password?: string }

/** 一跳填的内容转成连接；不完整时返回要提示的话。 */
function hopConnection(hop: Hop): NativeConnection | string {
  const server = `${hop.type}://${hop.host.trim()}:${hop.port || defaultProxyPorts[hop.type]}`
  if (!hop.host.trim() || !fingerprintProxyServerSchema.safeParse(server).success) return '请输入有效的代理地址'
  const username = hop.username.trim()
  if (username && !hop.password) return '请填写代理密码'
  return { kind: 'native', server, ...(username && { username, password: hop.password }) }
}

/**
 * 一跳的协议、地址端口、账号密码；往地址框粘贴整串（`socks5://账号:密码@主机:端口`、`主机:端口:账号:密码`）自动拆开。
 * `action` 放在端口后面（第二层的“测试”）。
 */
function HopFields({ id, hop, disabled, action, onChange }: {
  id: string; hop: Hop; disabled: boolean; action?: ReactNode; onChange(patch: Partial<Hop>): void
}) {
  const { t } = useLocale()
  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = parseProxyText(event.clipboardData.getData('text').trim())
    if (!pasted) return
    event.preventDefault()
    onChange({
      ...(pasted.scheme && pasted.scheme !== 'socks4' && { type: pasted.scheme }),
      host: pasted.host,
      port: pasted.port,
      ...(pasted.username !== undefined && { username: pasted.username }),
      ...(pasted.password !== undefined && { password: pasted.password }),
    })
  }
  return (
    <>
      <Row label="协议">
        <Segmented<HopType> label="协议" value={hop.type} options={hopOptions} disabled={disabled} onChange={(type) => onChange({ type })} />
      </Row>
      <Row label="代理地址" htmlFor={`${id}-host`}>
        <div className="flex items-center gap-2">
          <Input id={`${id}-host`} className="min-w-0 flex-1" value={hop.host} autoComplete="off" disabled={disabled} placeholder={t('主机地址')}
            title={t('粘贴整串会自动拆分')} onPaste={paste} onChange={(event) => onChange({ host: event.target.value })} />
          <Input aria-label={t('端口')} className="w-24 shrink-0" value={hop.port} inputMode="numeric" autoComplete="off" disabled={disabled}
            placeholder={defaultProxyPorts[hop.type]} title={t('留空用默认端口')}
            onChange={(event) => onChange({ port: event.target.value.replace(/\D/g, '').slice(0, 5) })} />
          {action}
        </div>
      </Row>
      <Row label="账号" htmlFor={`${id}-username`}>
        <Input id={`${id}-username`} value={hop.username} autoComplete="off" disabled={disabled} placeholder={t('没有账号时留空')}
          onChange={(event) => onChange({ username: event.target.value })} />
      </Row>
      <Row label="密码" htmlFor={`${id}-password`}>
        <Input id={`${id}-password`} type="password" autoComplete="new-password" value={hop.password}
          disabled={disabled || !hop.username.trim()} onChange={(event) => onChange({ password: event.target.value })} />
      </Row>
    </>
  )
}

/**
 * 链式代理（docs/proxy-pool-design.md 决定 6）：第一层是浏览器先连的代理（本机出口，例如本机的 VPN 或代理软件），可以从
 * 代理配置里选，也可以新填；第二层是落地代理，网站看到的出口。保存时第二层存成一个代理、前置代理是第一层（新填的第一层
 * 先存成一个未分组的代理，地址已在列表里时直接用那个），和单个添加里选“前置代理”一样。
 */
export function ChainForm({ entries, groups, defaultGroup, onSaved, onCancel, onStateChange }: {
  entries: readonly ProxyPoolEntry[]; groups: readonly string[]; defaultGroup: string
  onSaved(entry: ProxyPoolEntry): void; onCancel(): void; onStateChange(state: ProxyFormState): void
}) {
  const workspace = useWorkspace()
  const { t } = useLocale()
  const { client } = useCore()
  const id = useId()
  const candidates = useMemo(() => upstreamCandidates(entries, []), [entries])
  const [firstMode, setFirstMode] = useState<'pool' | 'new'>(candidates.length ? 'pool' : 'new')
  const [firstId, setFirstId] = useState<string | null>(null)
  const [first, setFirst] = useState<Hop>(emptyHop)
  const [second, setSecond] = useState<Hop>(emptyHop)
  const [name, setName] = useState('')
  const [group, setGroup] = useState(defaultGroup)
  const [testing, setTesting] = useState(false)
  const [notice, setNotice] = useState('')
  const [draft, setDraft] = useState<{ key: string; result: CheckLine } | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useReportFormState(
    firstId !== null || Boolean(first.host.trim() || second.host.trim() || name.trim()) || group !== defaultGroup, saving, onStateChange)
  const touched = () => {
    setError('')
    setNotice('')
  }
  const landing = hopConnection(second)
  const testKey = JSON.stringify([firstId, second])
  const canTest = firstMode === 'pool' && Boolean(firstId) && typeof landing !== 'string'

  const test = async () => {
    if (!client || testing || !firstId) return
    if (typeof landing === 'string') return setNotice(landing)
    setTesting(true)
    setNotice('')
    try {
      setDraft({ key: testKey, result: await client.browsers.testPoolProxy({ upstreamId: firstId, connection: landing }) })
    } catch (cause) {
      setDraft({ key: testKey, result: { ok: false, error: errorText(cause) } })
    } finally {
      setTesting(false)
    }
  }
  const submit = async () => {
    if (firstMode === 'pool' && !firstId) return setError('请选择第一层代理')
    const upstream = firstMode === 'new' ? hopConnection(first) : null
    if (typeof upstream === 'string') return setError(t('第一层：{message}', { message: t(upstream) }))
    if (typeof landing === 'string') return setError(t('第二层：{message}', { message: t(landing) }))
    const checked = proxyPoolGroupSchema.safeParse(group)
    if (group.trim() && !checked.success) return setError(checked.error.issues[0]?.message ?? '分组名无效')
    setSaving(true)
    setError('')
    let created: string | null = null
    try {
      let upstreamId = firstId
      if (upstream) {
        // 第一层是出口前的一跳，单独用不对：不放进分组（免得按分组启动时被挑中）。
        const same = entries.find((entry) => entry.server === upstream.server && (entry.username ?? '') === (upstream.username ?? ''))
        if (same) upstreamId = same.id
        else {
          created = (await workspace.proxyPool.save({ group: null, connection: upstream, upstreamId: null })).id
          upstreamId = created
        }
      }
      onSaved(await workspace.proxyPool.save({
        ...(name.trim() && { name: name.trim() }),
        group: groupValue(group),
        connection: landing,
        upstreamId,
      }))
    } catch (cause) {
      if (created) await workspace.proxyPool.remove({ ids: [created] }).catch(() => undefined)
      setError(errorText(cause))
      setSaving(false)
    }
  }
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => {
      event.preventDefault()
      void submit()
    }}>
      <ScrollArea className="min-h-0 flex-1" contentClassName="space-y-5 px-4 py-4 sm:px-6">
        <p className="text-muted-foreground text-xs">
          {t('浏览器先连第一层，再经它连第二层，网站看到的出口是第二层。例如第一层是本机的 VPN 或代理软件，第二层是住宅代理。')}
        </p>
        <SheetSection title={t('第一层 · 本机出口')}>
          <Row label="来源">
            <Segmented<'pool' | 'new'> label="来源" value={firstMode} disabled={saving}
              options={[{ value: 'pool', label: '从代理配置选' }, { value: 'new', label: '新填写' }]}
              onChange={(mode) => {
                setFirstMode(mode)
                touched()
              }} />
          </Row>
          {firstMode === 'pool' ? (
            <Row label="代理" htmlFor={`${id}-first`}>
              <PoolProxySelect id={`${id}-first`} value={firstId} entries={candidates} noneLabel="请选择" disabled={saving}
                onChange={(next) => {
                  setFirstId(next)
                  touched()
                }} />
            </Row>
          ) : (
            <HopFields id={`${id}-first`} hop={first} disabled={saving} onChange={(patch) => {
              setFirst((current) => ({ ...current, ...patch }))
              touched()
            }} />
          )}
        </SheetSection>
        <SheetSection title={t('第二层 · 落地代理')}>
          <HopFields id={`${id}-second`} hop={second} disabled={saving} action={(
            <Button type="button" variant="outline" className="shrink-0" aria-busy={testing} disabled={saving || testing || !client || !canTest}
              title={firstMode === 'new' ? t('新填写的第一层保存后会自动检测整条链路')
                : canTest ? undefined : t('选好第一层、填好地址后才能测试')}
              onClick={() => void test()}>
              {testing && <Spinner />}{t('测试')}
            </Button>
          )} onChange={(patch) => {
            setSecond((current) => ({ ...current, ...patch }))
            touched()
          }} />
          {(notice || draft?.key === testKey) && <CheckSummary line={draft?.key === testKey ? draft.result : null} notice={notice} />}
        </SheetSection>
        <SheetSection title={t('信息')}>
          <Row label="名称" htmlFor={`${id}-name`}>
            <Input id={`${id}-name`} value={name} maxLength={100} autoComplete="off" disabled={saving} placeholder={t('默认用地址')}
              onChange={(event) => setName(event.target.value)} />
          </Row>
          <Row label="分组" htmlFor={`${id}-group`}>
            <GroupInput id={`${id}-group`} value={group} groups={groups} disabled={saving} onChange={setGroup} />
            <p className="text-muted-foreground text-xs">{t('只有第二层放进分组；新填写的第一层保存为未分组的代理。')}</p>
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
