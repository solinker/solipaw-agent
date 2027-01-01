import { useId, useMemo, useRef, useState } from 'react'
import { DownloadIcon } from 'lucide-react'
import {
  connectionServer,
  MAX_POOL_IMPORT,
  nativeProxyTypes,
  proxyPoolGroupSchema,
  proxyPoolTypeLabels,
  type NativeProxyType,
  type ProxyConnection,
  type ProxyPoolEntry,
  type ProxyPoolSource,
} from '@solipaw/contracts'
import type { ProxyImportParseResult } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { FieldError } from '@solipaw/ui/components/field'
import { Input } from '@solipaw/ui/components/input'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { SheetFooter } from '@solipaw/ui/components/sheet'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Switch } from '@solipaw/ui/components/switch'
import { Textarea } from '@solipaw/ui/components/textarea'
import { SheetSection } from '@/components/sheet-section'
import { useLocale } from '@/i18n/locale-provider'
import { useWorkspace } from '@/providers/desktop-provider'
import { useCore } from '@/providers/desktop-provider'
import { upstreamCandidates } from '../_lib/proxy-pool-view'
import {
  errorText, groupValue, GroupInput, ParseSummary, PoolProxySelect, Row, Segmented, useImportParse, useReportFormState, type ProxyFormState,
} from './proxy-form-parts'
import { SavedSourcesView } from './proxy-saved-sources'
import { connectionRowMeta, IntervalSelect, NodePicker, type NodePickerRow } from './proxy-subscription-parts'

const schemeOptions = nativeProxyTypes.map((type) => ({ value: type, label: proxyPoolTypeLabels[type] }))

type Item = { name?: string | undefined; connection: ProxyConnection }
/** 和列表里的代理比的键：地址加账号（节点只比地址）。 */
const addressKey = (connection: ProxyConnection) =>
  `${connectionServer(connection)}#${connection.kind === 'native' ? (connection.username ?? '') : ''}`

type Pulled = { url: string; host: string; fetchVia: string | null; parsed: ProxyImportParseResult; seq: number }
type SubscriptionMode = 'url' | 'paste' | 'saved'

const hostOf = (text: string) => {
  try {
    const url = new URL(text)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.hostname : ''
  } catch {
    return ''
  }
}

/**
 * 订阅导入（docs/proxy-pool-design.md “导入”“订阅”）：通过顶部分段切换“订阅地址”“粘贴内容”和“已保存的订阅”，
 * 避免三种场景挤在同一屏或弹出窄侧栏。从订阅地址拉取后默认不勾（订阅常有上百个节点），粘贴的默认全勾（已在列表中的除外）；
 * 已保存的订阅可在编辑页重新拉取并再次增减节点。
 */
export function SubscriptionForm({ entries, groups, sources, defaultGroup, onImported, onSourcesChanged, onCancel, onStateChange }: {
  entries: readonly ProxyPoolEntry[]; groups: readonly string[]; sources: readonly ProxyPoolSource[]; defaultGroup: string
  onImported(result: { added: number; skipped: number }): void; onSourcesChanged(): Promise<void> | void; onCancel(): void
  onStateChange(state: ProxyFormState): void
}) {
  const workspace = useWorkspace()
  const { t } = useLocale()
  const { client } = useCore()
  const id = useId()
  const [requestedMode, setRequestedMode] = useState<SubscriptionMode>('url')
  const mode: SubscriptionMode = requestedMode === 'saved' && sources.length === 0 ? 'url' : requestedMode
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null)
  const editingSavedSource = mode === 'saved' && editingSourceId !== null && sources.some((source) => source.id === editingSourceId)

  const [url, setUrl] = useState('')
  const [fetchVia, setFetchVia] = useState<string | null>(null)
  const [pulling, setPulling] = useState(false)
  const [pulled, setPulled] = useState<Pulled | null>(null)
  const [pullError, setPullError] = useState('')
  const [text, setText] = useState('')
  const [scheme, setScheme] = useState<NativeProxyType>('socks5')
  const [picked, setPicked] = useState<{ key: string; ids: Set<string> } | null>(null)
  const [group, setGroup] = useState(defaultGroup)
  const [upstreamId, setUpstreamId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [intervalMinutes, setIntervalMinutes] = useState(720)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedState, setSavedState] = useState<ProxyFormState>({ dirty: false, saving: false })
  const pulls = useRef(0)

  const importDirty = mode === 'url'
    ? Boolean(url.trim() || pulled) || group !== defaultGroup || upstreamId !== null
    : mode === 'paste'
      ? Boolean(text.trim()) || group !== defaultGroup || upstreamId !== null
      : false
  const busy = mode === 'saved' ? savedState.saving : (saving || pulling)
  useReportFormState(mode === 'saved' ? savedState.dirty : importDirty, busy, onStateChange)

  const pasted = useImportParse(mode === 'paste' ? text : '', scheme)
  const parsed = mode === 'url' ? (pulled?.parsed ?? null) : pasted.parsed
  const items: readonly Item[] = useMemo(() => parsed?.items ?? [], [parsed])
  const existing = useMemo(() => {
    const keys = new Set(entries.map((entry) => `${entry.server}#${entry.username ?? ''}`))
    return new Set(items.flatMap((item, index) => (keys.has(addressKey(item.connection)) ? [String(index)] : [])))
  }, [entries, items])

  const rows: NodePickerRow[] = useMemo(
    () => items.map((item, index) => {
      const key = String(index)
      const meta = connectionRowMeta(item)
      return {
        key,
        name: meta.name,
        type: meta.type,
        address: meta.address,
        ...(existing.has(key) && { badge: { label: '已在列表中', tone: 'muted' } }),
      }
    }),
    [items, existing],
  )

  const itemsKey = mode === 'url' ? (pulled ? `pull:${pulled.seq}` : 'pull:none') : `text:${scheme}\n${text}`
  const chosen: ReadonlySet<string> = picked?.key === itemsKey
    ? picked.ids
    : mode === 'url'
      ? new Set()
      : new Set(items.flatMap((_, index) => (existing.has(String(index)) ? [] : [String(index)])))
  const candidates = useMemo(() => upstreamCandidates(entries, []), [entries])

  const modeOptions = useMemo(() => [
    { value: 'url' as const, label: '订阅地址' },
    { value: 'paste' as const, label: '粘贴内容' },
    ...(sources.length > 0 ? [{ value: 'saved' as const, label: '已保存的订阅', count: sources.length }] : []),
  ], [sources.length])

  const pull = async () => {
    if (!client || pulling) return
    const target = url.trim()
    const host = hostOf(target)
    if (!host) return setPullError('订阅地址要是 http 或 https 网址')
    setPulling(true)
    setPullError('')
    setError('')
    try {
      const result = await client.browsers.fetchPoolSource({ url: target, fetchVia })
      pulls.current += 1
      setPulled({ url: target, host, fetchVia, parsed: result, seq: pulls.current })
    } catch (cause) {
      setPulled(null)
      setPullError(errorText(cause))
    } finally {
      setPulling(false)
    }
  }

  const submit = async () => {
    const selected = items.filter((_, index) => chosen.has(String(index)))
    if (!selected.length) return setError('请勾选要导入的节点')
    if (selected.length > MAX_POOL_IMPORT) return setError(`一次最多导入 ${MAX_POOL_IMPORT} 个`)
    const checked = proxyPoolGroupSchema.safeParse(group)
    if (group.trim() && !checked.success) return setError(checked.error.issues[0]?.message ?? '分组名无效')
    setSaving(true)
    setError('')
    try {
      onImported(await workspace.proxyPool.import({
        group: groupValue(group),
        upstreamId,
        items: selected.map((item) => ({ ...(item.name && { name: item.name.slice(0, 100) }), connection: item.connection })),
        source: mode === 'url' && pulled
          ? { name: (name.trim() || pulled.host).slice(0, 60), url: pulled.url, autoRefresh, intervalMinutes, fetchVia: pulled.fetchVia }
          : null,
      }))
    } catch (cause) {
      setError(errorText(cause))
      setSaving(false)
    }
  }

  const showNodes = mode === 'url' ? items.length > 0 : (items.length > 0 || Boolean(text.trim()))

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!editingSavedSource && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2 sm:px-6">
          <Segmented<SubscriptionMode>
            label="订阅导入"
            value={mode}
            options={modeOptions}
            disabled={busy}
            onChange={(next) => {
              setRequestedMode(next)
              setEditingSourceId(null)
              setError('')
            }}
          />
        </div>
      )}

      {mode === 'saved' ? (
        <SavedSourcesView
          sources={sources}
          entries={entries}
          groups={groups}
          editingId={editingSourceId}
          onEditingChange={setEditingSourceId}
          onChanged={onSourcesChanged}
          onClose={onCancel}
          onStateChange={setSavedState}
        />
      ) : (
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <ScrollArea className="min-h-0 flex-1" contentClassName="space-y-5 px-4 py-4 sm:px-6">
            {mode === 'url' ? (
              <SheetSection title={t('订阅来源')}>
                <Row label="订阅地址" htmlFor={`${id}-url`}>
                  <div className="flex gap-2">
                    <Input
                      id={`${id}-url`}
                      value={url}
                      autoComplete="off"
                      spellCheck={false}
                      disabled={saving || pulling}
                      placeholder="https://"
                      onChange={(event) => {
                        setUrl(event.target.value)
                        setPulled(null)
                        setPullError('')
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                        event.preventDefault()
                        void pull()
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      aria-busy={pulling}
                      disabled={!client || saving || pulling || !url.trim()}
                      onClick={() => void pull()}
                    >
                      {pulling ? <Spinner /> : <DownloadIcon />}{t(pulling ? '拉取中…' : '拉取')}
                    </Button>
                  </div>
                  {pullError ? (
                    <FieldError className="text-xs">{t(pullError)}</FieldError>
                  ) : pulled ? (
                    <p className="text-success text-xs">
                      {t('已从 {host} 拉取 {count} 个节点，在下面勾选要导入的。', { host: pulled.host, count: items.length })}
                    </p>
                  ) : (
                    <p className="text-muted-foreground text-xs">
                      {t('支持 Clash / mihomo 订阅和 Base64 分享链接订阅。在这台电脑上拉取，拉到的节点先列出来，勾选后才导入。')}
                    </p>
                  )}
                </Row>
                <Row label="拉取经过" htmlFor={`${id}-via`} title="订阅地址在本机打不开时，可以经池里的一个代理拉取">
                  <PoolProxySelect
                    id={`${id}-via`}
                    value={fetchVia}
                    entries={entries}
                    noneLabel="直连"
                    disabled={saving || pulling}
                    onChange={setFetchVia}
                  />
                </Row>
              </SheetSection>
            ) : (
              <SheetSection title={t('粘贴内容')}>
                <Row label="代理内容" htmlFor={`${id}-text`}>
                  <Textarea
                    id={`${id}-text`}
                    value={text}
                    rows={7}
                    spellCheck={false}
                    disabled={saving}
                    className="max-h-72 min-h-36 font-mono text-xs"
                    placeholder={'proxies:\n  - name: 香港 1\n    type: vless\n    server: example.com\n    port: 443\n    uuid: your-uuid\n\nvmess://…  trojan://…  ss://…  hy2://…\nproxy.example.com:8000:user:pass'}
                    onChange={(event) => {
                      setText(event.target.value)
                      setError('')
                    }}
                  />
                  <p className="text-muted-foreground text-xs">
                    {t('Clash / mihomo 配置（YAML）、Base64 订阅内容、分享链接，或每行一个代理；行尾的 #名称 用作代理名称。')}
                  </p>
                  {text.trim() !== '' && (
                    <div className="flex flex-wrap items-center gap-2" title={t('没写协议的行用这里选的协议')}>
                      <span className="text-muted-foreground text-xs">{t('默认协议')}</span>
                      <Segmented<NativeProxyType> label="默认协议" value={scheme} options={schemeOptions} disabled={saving} onChange={setScheme} />
                    </div>
                  )}
                </Row>
              </SheetSection>
            )}

            {showNodes && (
              <SheetSection title={t('选择节点')}>
                {(mode === 'url' ? Boolean(pulled && (pulled.parsed.invalid.length > 0 || pulled.parsed.duplicates > 0)) : true) && (
                  <ParseSummary parsed={parsed} error={mode === 'url' ? '' : pasted.error} pending={mode === 'paste' && pasted.pending} />
                )}
                {rows.length > 0 && (
                  <NodePicker
                    rows={rows}
                    chosen={chosen}
                    disabled={saving}
                    onChange={(ids) => {
                      setPicked({ key: itemsKey, ids })
                      setError('')
                    }}
                  />
                )}
              </SheetSection>
            )}

            <SheetSection title={t('导入设置')}>
              {mode === 'url' && pulled && (
                <Row label="订阅名称" htmlFor={`${id}-name`}>
                  <Input
                    id={`${id}-name`}
                    value={name}
                    maxLength={60}
                    autoComplete="off"
                    disabled={saving}
                    placeholder={pulled.host}
                    onChange={(event) => setName(event.target.value)}
                  />
                  <p className="text-muted-foreground text-xs">{t('列表的“来源”显示这个名称。同一订阅地址再导入时沿用原来的订阅。')}</p>
                </Row>
              )}
              <Row label="分组" htmlFor={`${id}-group`}>
                <GroupInput id={`${id}-group`} value={group} groups={groups} disabled={saving} onChange={setGroup} />
              </Row>
              <Row label="前置代理" htmlFor={`${id}-upstream`}>
                <PoolProxySelect
                  id={`${id}-upstream`}
                  value={upstreamId}
                  entries={candidates}
                  noneLabel="不使用"
                  disabled={saving}
                  onChange={setUpstreamId}
                />
                <p className="text-muted-foreground text-xs">{t('导入的代理都先经这个代理再连接。')}</p>
              </Row>
              {mode === 'url' && (
                <Row label="自动更新">
                  <div className="flex flex-wrap items-center gap-3">
                    <Switch
                      checked={autoRefresh}
                      disabled={saving}
                      aria-label={t('自动更新')}
                      onCheckedChange={(on) => setAutoRefresh(on === true)}
                    />
                    {autoRefresh && <IntervalSelect value={intervalMinutes} disabled={saving} onChange={setIntervalMinutes} />}
                  </div>
                  <p className="text-muted-foreground text-xs">
                    {t('导入的节点记在这个订阅下，按间隔重新拉取，只更新勾选导入的这些（按名称、其次按地址对上），订阅里新出现的节点不会自动加入；订阅里没了的标记为“订阅已移除”，不会自动删除。')}
                  </p>
                </Row>
              )}
            </SheetSection>

            {error && <FieldError className="text-xs">{t(error)}</FieldError>}
          </ScrollArea>

          <SheetFooter className="border-t sm:flex-row-reverse">
            <Button type="submit" disabled={saving || pulling || !chosen.size}>
              {saving && <Spinner />}{t('导入 {count} 个', { count: chosen.size })}
            </Button>
            <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>{t('取消')}</Button>
          </SheetFooter>
        </form>
      )}
    </div>
  )
}
