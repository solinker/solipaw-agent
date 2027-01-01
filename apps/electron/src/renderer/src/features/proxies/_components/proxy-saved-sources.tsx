import { useId, useMemo, useRef, useState } from 'react'
import { ArrowLeftIcon, DownloadIcon, PencilIcon, RefreshCwIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react'
import {
  connectionServer,
  defaultPoolProxyName,
  isNativeProxyType,
  MAX_POOL_IMPORT,
  proxyPoolGroupSchema,
  type ProxyConnection,
  type ProxyPoolEntry,
  type ProxyPoolSource,
} from '@solipaw/contracts'
import type { ProxyImportParseResult } from '@solipaw/api/desktop'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle,
} from '@solipaw/ui/components/alert-dialog'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { FieldError } from '@solipaw/ui/components/field'
import { Input } from '@solipaw/ui/components/input'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { SheetFooter } from '@solipaw/ui/components/sheet'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Switch } from '@solipaw/ui/components/switch'
import { toast } from '@solipaw/ui/components/toast'
import { SheetSection } from '@/components/sheet-section'
import { useLocale } from '@/i18n/locale-provider'
import { useWorkspace } from '@/providers/desktop-provider'
import { useCore } from '@/providers/desktop-provider'
import { errorToast } from '@/hooks/use-error-toast'
import { formatDateTime } from '../../fingerprints/_lib/fingerprint-format'
import { splitServer, upstreamCandidates } from '../_lib/proxy-pool-view'
import {
  errorText, groupValue, GroupInput, ParseSummary, PoolProxySelect, Row, typeLabel, useReportFormState, type ProxyFormState,
} from './proxy-form-parts'
import {
  connectionRowMeta, intervalLabel, IntervalSelect, NodePicker, sourceSyncToast, type NodePickerRow,
} from './proxy-subscription-parts'

type SourceMatch = { entryId: string | null; inOther: boolean; changed: boolean }
type FetchedSource = {
  parsed: ProxyImportParseResult
  items: { name: string; connection: ProxyConnection }[]
  matches: SourceMatch[]
  missingIds: string[]
  seq: number
}

const itemKey = (index: number) => `item:${index}`
const missingKey = (id: string) => `missing:${id}`

/**
 * 编辑单个已保存的订阅：支持点击“重新拉取”获取该订阅的全部节点，已导入的默认勾选，
 * 用户可勾选新增节点或取消勾选移除未在用的旧节点，同时支持修改订阅名称、分组、自动更新和拉取代理。
 */
export function SavedSourceEditor({ source, entries, groups, onChanged, onBack, onRequestDelete, onStateChange }: {
  source: ProxyPoolSource
  entries: readonly ProxyPoolEntry[]
  groups: readonly string[]
  onChanged(): Promise<void> | void
  onBack(): void
  onRequestDelete(source: ProxyPoolSource): void
  onStateChange(state: ProxyFormState): void
}) {
  const workspace = useWorkspace()
  const { t, locale } = useLocale()
  const { client } = useCore()
  const id = useId()
  const [name, setName] = useState(source.name)
  const [group, setGroup] = useState(source.group ?? '')
  const [autoRefresh, setAutoRefresh] = useState(source.autoRefresh)
  const [intervalMinutes, setIntervalMinutes] = useState(source.intervalMinutes)
  const [fetchVia, setFetchVia] = useState<string | null>(source.fetchVia)
  const [upstreamId, setUpstreamId] = useState<string | null>(null)
  const [pulling, setPulling] = useState(false)
  const [pullError, setPullError] = useState('')
  const [fetched, setFetched] = useState<FetchedSource | null>(null)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const pulls = useRef(0)

  const entryById = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])

  const diff = useMemo(() => {
    if (!fetched) return { addCount: 0, removeCount: 0, updateCount: 0, removeIds: [] as string[] }
    let addCount = 0
    let updateCount = 0
    const removeIds: string[] = []
    for (let index = 0; index < fetched.items.length; index++) {
      const match = fetched.matches[index]!
      const selected = chosen.has(itemKey(index))
      if (match.entryId) {
        if (!selected) removeIds.push(match.entryId)
        else if (match.changed) updateCount += 1
      } else if (!match.inOther && selected) {
        addCount += 1
      }
    }
    for (const entryId of fetched.missingIds) {
      if (!chosen.has(missingKey(entryId))) removeIds.push(entryId)
    }
    return { addCount, removeCount: removeIds.length, updateCount, removeIds }
  }, [fetched, chosen])

  const settingsChanged =
    name.trim() !== source.name ||
    group.trim() !== (source.group ?? '') ||
    autoRefresh !== source.autoRefresh ||
    intervalMinutes !== source.intervalMinutes ||
    fetchVia !== source.fetchVia
  const nodesChanged = diff.addCount > 0 || diff.removeCount > 0 || diff.updateCount > 0
  const dirty = settingsChanged || nodesChanged
  const busy = saving || pulling
  useReportFormState(dirty, busy, onStateChange)

  const candidates = useMemo(() => upstreamCandidates(entries, diff.removeIds), [entries, diff.removeIds])

  const rows: NodePickerRow[] = useMemo(() => {
    if (!fetched) return []
    const list: NodePickerRow[] = fetched.items.map((item, index) => {
      const match = fetched.matches[index]!
      const meta = connectionRowMeta(item)
      const entry = match.entryId ? entryById.get(match.entryId) : undefined
      const hints: string[] = []
      if (entry && entry.name !== item.name) hints.push(t('本地名称：{name}', { name: entry.name }))
      let badge: NodePickerRow['badge']
      let disabled = false
      if (entry && entry.usedBy > 0) {
        disabled = true
        badge = { label: '使用中', tone: 'muted' }
        hints.push(t('有 {count} 个配置在用，不能取消导入', { count: entry.usedBy }))
      } else if (entry && entry.chainedBy > 0) {
        disabled = true
        badge = { label: '前置代理', tone: 'muted' }
        hints.push(t('有 {count} 个代理将其设为前置代理，不能取消导入', { count: entry.chainedBy }))
      } else if (match.entryId) {
        badge = match.changed ? { label: '配置有更新', tone: 'warning' } : { label: '已导入', tone: 'info' }
      } else if (match.inOther) {
        disabled = true
        badge = { label: '已在列表中', tone: 'muted' }
        hints.push(t('此代理已通过其他方式导入，无需重复导入'))
      }
      return {
        key: itemKey(index),
        name: meta.name,
        type: meta.type,
        address: meta.address,
        ...(badge && { badge }),
        ...(disabled && { disabled }),
        ...(hints.length > 0 && { hint: hints.join(' · ') }),
      }
    })
    for (const entryId of fetched.missingIds) {
      const entry = entryById.get(entryId)
      if (!entry) continue
      const { scheme, address } = splitServer(entry.server)
      const type = isNativeProxyType(entry.type) ? scheme : typeLabel(entry.type)
      let disabled = false
      let secondaryBadge: NodePickerRow['secondaryBadge']
      let hint: string | undefined
      if (entry.usedBy > 0) {
        disabled = true
        secondaryBadge = { label: '使用中', tone: 'muted' }
        hint = t('有 {count} 个配置在用，不能取消导入', { count: entry.usedBy })
      } else if (entry.chainedBy > 0) {
        disabled = true
        secondaryBadge = { label: '前置代理', tone: 'muted' }
        hint = t('有 {count} 个代理将其设为前置代理，不能取消导入', { count: entry.chainedBy })
      }
      list.push({
        key: missingKey(entryId),
        name: entry.name,
        type,
        address,
        badge: { label: '订阅已移除', tone: 'warning' },
        ...(secondaryBadge && { secondaryBadge }),
        ...(disabled && { disabled }),
        ...(hint && { hint }),
      })
    }
    return list
  }, [fetched, entryById, t])

  const refetch = async () => {
    if (!client || busy) return
    setPulling(true)
    setPullError('')
    setError('')
    try {
      const parsed = await client.browsers.fetchSavedPoolSource({ id: source.id, fetchVia })
      const items = parsed.items.map((item, index) => ({
        name: (item.name?.trim() || defaultPoolProxyName(connectionServer(item.connection)) || `节点 ${index + 1}`).slice(0, 100),
        connection: item.connection,
      }))
      const matched = await workspace.proxyPool.sources.match({ id: source.id, items })
      const initial = new Set<string>()
      matched.matches.forEach((match, index) => {
        if (match.entryId) initial.add(itemKey(index))
      })
      for (const entryId of matched.missingIds) initial.add(missingKey(entryId))
      pulls.current += 1
      setFetched({ parsed, items, matches: matched.matches, missingIds: matched.missingIds, seq: pulls.current })
      setChosen(initial)
    } catch (cause) {
      setPullError(errorText(cause))
    } finally {
      setPulling(false)
    }
  }

  const submit = async () => {
    const finalName = (name.trim() || source.host).slice(0, 60)
    if (!finalName) return setError('订阅名称不能为空')
    const checkedGroup = proxyPoolGroupSchema.safeParse(group)
    if (group.trim() && !checkedGroup.success) return setError(checkedGroup.error.issues[0]?.message ?? '分组名无效')

    if (fetched) {
      const selected = fetched.items.flatMap((item, index) => {
        if (!chosen.has(itemKey(index))) return []
        const match = fetched.matches[index]!
        return [{ ...(match.entryId && { entryId: match.entryId }), name: item.name, connection: item.connection }]
      })
      if (selected.length > MAX_POOL_IMPORT) return setError(`一次最多导入 ${MAX_POOL_IMPORT} 个`)
      const keptMissingIds = fetched.missingIds.filter((entryId) => chosen.has(missingKey(entryId)))

      setSaving(true)
      setError('')
      try {
        const result = await workspace.proxyPool.sources.apply({
          id: source.id,
          name: finalName,
          group: groupValue(group),
          autoRefresh,
          intervalMinutes,
          fetchVia,
          upstreamId: diff.addCount > 0 ? upstreamId : null,
          selected,
          removeIds: diff.removeIds,
          missingIds: keptMissingIds,
        })
        const parts = [
          result.added ? t('新增 {count} 个', { count: result.added }) : '',
          result.updated ? t('更新 {count} 个', { count: result.updated }) : '',
          result.removed ? t('移除 {count} 个', { count: result.removed }) : '',
          result.skipped ? t('跳过 {count} 个重复', { count: result.skipped }) : '',
        ].filter(Boolean)
        toast.add({
          type: 'success',
          title: t('已保存订阅“{name}”', { name: finalName }),
          description: parts.join('，') || undefined,
        })
        await onChanged()
        onBack()
      } catch (cause) {
        setError(errorText(cause))
        setSaving(false)
      }
      return
    }

    setSaving(true)
    setError('')
    try {
      await workspace.proxyPool.sources.save({
        id: source.id,
        name: finalName,
        group: groupValue(group),
        autoRefresh,
        intervalMinutes,
        fetchVia,
      })
      toast.add({ type: 'success', title: t('已保存订阅“{name}”', { name: finalName }) })
      await onChanged()
      onBack()
    } catch (cause) {
      setError(errorText(cause))
      setSaving(false)
    }
  }

  const showHost = Boolean(source.host && source.host !== source.name)
  const diffSummary = fetched && (diff.addCount > 0 || diff.removeCount > 0 || diff.updateCount > 0) ? (
    <div className="flex flex-wrap items-center gap-1">
      {diff.addCount > 0 && (
        <Badge variant="outline" className="border-success/35 bg-success/10 text-success font-normal tabular-nums">
          {t('+{count} 新增', { count: diff.addCount })}
        </Badge>
      )}
      {diff.removeCount > 0 && (
        <Badge variant="outline" className="border-destructive/35 bg-destructive/10 text-destructive font-normal tabular-nums">
          {t('-{count} 移除', { count: diff.removeCount })}
        </Badge>
      )}
      {diff.updateCount > 0 && (
        <Badge variant="outline" className="border-warning/35 bg-warning/10 text-warning font-normal tabular-nums">
          {t('{count} 更新', { count: diff.updateCount })}
        </Badge>
      )}
    </div>
  ) : null

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="bg-muted/25 flex shrink-0 items-center gap-2 border-b px-4 py-2 sm:px-6">
        <Button type="button" size="sm" variant="ghost" className="-ml-2 shrink-0" disabled={busy} onClick={onBack}>
          <ArrowLeftIcon />{t('返回')}
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-sm font-medium" title={source.name}>{source.name}</span>
            {showHost && <span className="text-muted-foreground truncate font-mono text-xs" title={source.host}>{source.host}</span>}
          </div>
        </div>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="text-muted-foreground hover:text-destructive shrink-0"
          aria-label={t('删除 {name}', { name: source.name })}
          title={t('删除')}
          disabled={busy}
          onClick={() => onRequestDelete(source)}
        >
          <Trash2Icon />
        </Button>
      </div>

      <ScrollArea className="min-h-0 flex-1" contentClassName="space-y-5 px-4 py-4 sm:px-6">
        <SheetSection
          title={t('订阅节点')}
          action={(
            <Button type="button" size="sm" variant="outline" aria-busy={pulling} disabled={!client || busy} onClick={() => void refetch()}>
              {pulling ? <Spinner /> : <DownloadIcon />}{t(pulling ? '拉取中…' : '重新拉取')}
            </Button>
          )}
        >
          {!fetched ? (
            <div className="bg-muted/30 space-y-2 rounded-lg border px-3.5 py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
                <span className="text-foreground font-medium">{t('当前已导入 {count} 个节点', { count: source.count })}</span>
                {source.missing > 0 && <span className="text-warning">{t('{count} 个已从订阅移除', { count: source.missing })}</span>}
                <span className="text-muted-foreground">
                  {source.refreshedAt ? t('更新于 {time}', { time: formatDateTime(source.refreshedAt, locale) }) : t('还没有更新过')}
                </span>
              </div>
              <p className="text-muted-foreground text-xs">
                {t('点击“重新拉取”获取订阅里的全部节点，已导入的会自动勾选，可再次勾选新增或取消导入。')}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <p className="text-success text-xs">{t('已拉取 {count} 个节点，可调整勾选后保存。', { count: fetched.items.length })}</p>
              {(fetched.parsed.invalid.length > 0 || fetched.parsed.duplicates > 0) && (
                <ParseSummary parsed={fetched.parsed} error="" pending={false} />
              )}
              <NodePicker
                key={fetched.seq}
                rows={rows}
                chosen={chosen}
                disabled={busy}
                summary={diffSummary}
                onChange={(next) => {
                  setChosen(next)
                  setError('')
                }}
              />
            </div>
          )}
          {pullError ? (
            <FieldError className="text-xs">{t(pullError)}</FieldError>
          ) : !fetched && source.error ? (
            <div className="bg-destructive/10 text-destructive flex items-start gap-1.5 rounded-lg px-2.5 py-2 text-xs">
              <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
              <span className="min-w-0 break-words">{t('上次更新失败：{error}', { error: t(source.error) })}</span>
            </div>
          ) : null}
        </SheetSection>

        <SheetSection title={t('订阅设置')}>
          <Row label="订阅名称" htmlFor={`${id}-name`}>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={60}
              autoComplete="off"
              disabled={busy}
              placeholder={source.host}
              onChange={(event) => {
                setName(event.target.value)
                setError('')
              }}
            />
          </Row>
          <Row label="分组" htmlFor={`${id}-group`}>
            <GroupInput
              id={`${id}-group`}
              value={group}
              groups={groups}
              disabled={busy}
              onChange={(next) => {
                setGroup(next)
                setError('')
              }}
            />
            <p className="text-muted-foreground text-xs">{t('新勾选导入的节点将放入此分组，已导入节点保持原分组。')}</p>
          </Row>
          {fetched && diff.addCount > 0 && (
            <Row label="前置代理" htmlFor={`${id}-upstream`}>
              <PoolProxySelect
                id={`${id}-upstream`}
                value={upstreamId}
                entries={candidates}
                noneLabel="不使用"
                disabled={busy}
                onChange={setUpstreamId}
              />
              <p className="text-muted-foreground text-xs">{t('仅对本次新勾选导入的节点生效。')}</p>
            </Row>
          )}
          <Row label="自动更新">
            <div className="flex flex-wrap items-center gap-3">
              <Switch
                checked={autoRefresh}
                disabled={busy}
                aria-label={t('自动更新')}
                onCheckedChange={(on) => setAutoRefresh(on === true)}
              />
              {autoRefresh && <IntervalSelect value={intervalMinutes} disabled={busy} onChange={setIntervalMinutes} />}
            </div>
          </Row>
          <Row label="拉取经过" htmlFor={`${id}-via`} title="订阅地址在本机打不开时，可以经池里的一个代理拉取">
            <PoolProxySelect
              id={`${id}-via`}
              value={fetchVia}
              entries={entries}
              noneLabel="直连"
              disabled={busy}
              onChange={setFetchVia}
            />
            <p className="text-muted-foreground text-xs">{t('修改后可点击上方“重新拉取”按此代理拉取。')}</p>
          </Row>
        </SheetSection>

        {error && <FieldError className="text-xs">{t(error)}</FieldError>}
      </ScrollArea>

      <SheetFooter className="border-t sm:flex-row-reverse">
        <Button type="submit" disabled={busy || (!settingsChanged && !fetched)}>
          {saving && <Spinner />}{t('保存更改')}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onBack}>{t('取消')}</Button>
      </SheetFooter>
    </form>
  )
}

/** 已保存订阅的卡片列表视图。 */
function SavedSourcesList({ sources, refreshing, busy, onEdit, onRefresh, onRequestDelete, onClose, onStateChange }: {
  sources: readonly ProxyPoolSource[]
  refreshing: ReadonlySet<string>
  busy: boolean
  onEdit(id: string): void
  onRefresh(ids: readonly string[]): void
  onRequestDelete(source: ProxyPoolSource): void
  onClose(): void
  onStateChange(state: ProxyFormState): void
}) {
  const { t, locale } = useLocale()
  const { client } = useCore()
  useReportFormState(false, busy, onStateChange)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ScrollArea className="min-h-0 flex-1" contentClassName="space-y-4 px-4 py-4 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <p className="text-muted-foreground text-xs tabular-nums">
            {t('共 {count} 个已保存的订阅', { count: sources.length })}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !client || !sources.length}
            onClick={() => onRefresh(sources.map((source) => source.id))}
          >
            {refreshing.size > 1 ? <Spinner /> : <RefreshCwIcon />}{t('全部更新')}
          </Button>
        </div>

        {!sources.length && <p className="text-muted-foreground py-8 text-center text-sm">{t('暂无数据')}</p>}

        <div className="space-y-3">
          {sources.map((source) => {
            const showHost = Boolean(source.host && source.host !== source.name)
            const isRefreshing = refreshing.has(source.id)
            return (
              <div key={source.id} aria-label={source.name} className="bg-card space-y-2.5 rounded-xl border p-4">
                <div className="flex items-start gap-2.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex min-w-0 items-baseline gap-2">
                      <span className="truncate text-sm font-medium" title={source.name}>{source.name}</span>
                      {showHost && (
                        <span className="text-muted-foreground truncate font-mono text-xs" title={source.host}>{source.host}</span>
                      )}
                    </div>
                    <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
                      <span>{t('已导入 {count} 个节点', { count: source.count })}</span>
                      {source.missing > 0 && (
                        <span className="text-warning">{t('{count} 个已从订阅移除', { count: source.missing })}</span>
                      )}
                      {source.group && <span>{t('分组：{group}', { group: source.group })}</span>}
                      <span>
                        {source.autoRefresh
                          ? t('自动更新：{interval}', { interval: intervalLabel(t, source.intervalMinutes) })
                          : t('手动更新')}
                      </span>
                      <span>
                        {source.refreshedAt ? t('更新于 {time}', { time: formatDateTime(source.refreshedAt, locale) }) : t('还没有更新过')}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => onEdit(source.id)}
                    >
                      <PencilIcon />{t('编辑')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy || !client}
                      aria-busy={isRefreshing}
                      onClick={() => onRefresh([source.id])}
                    >
                      {isRefreshing ? <Spinner /> : <RefreshCwIcon />}{t('更新')}
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      aria-label={t('删除 {name}', { name: source.name })}
                      title={t('删除')}
                      disabled={busy}
                      onClick={() => onRequestDelete(source)}
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                </div>
                {source.error && (
                  <div className="bg-destructive/10 text-destructive flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-xs">
                    <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
                    <span className="min-w-0 break-words">{t('上次更新失败：{error}', { error: t(source.error) })}</span>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </ScrollArea>
      <SheetFooter className="border-t">
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('关闭')}</Button>
      </SheetFooter>
    </div>
  )
}

/**
 * 已保存的订阅列表与编辑视图（嵌在“订阅导入”抽屉内，不再挤在左侧窄面板）：
 * 列表展示每个订阅的导入数量、分组、自动更新策略和更新时间，支持快捷更新、删除和进入编辑页面重新拉取挑选节点。
 */
export function SavedSourcesView({ sources, entries, groups, editingId, onEditingChange, onChanged, onClose, onStateChange }: {
  sources: readonly ProxyPoolSource[]
  entries: readonly ProxyPoolEntry[]
  groups: readonly string[]
  editingId: string | null
  onEditingChange(id: string | null): void
  onChanged(): Promise<void> | void
  onClose(): void
  onStateChange(state: ProxyFormState): void
}) {
  const workspace = useWorkspace()
  const { t } = useLocale()
  const { client } = useCore()
  const [refreshing, setRefreshing] = useState<ReadonlySet<string>>(new Set())
  const [deleting, setDeleting] = useState<ProxyPoolSource | null>(null)
  const [working, setWorking] = useState(false)

  const editingSource = editingId ? (sources.find((source) => source.id === editingId) ?? null) : null
  const listBusy = refreshing.size > 0 || working

  const refresh = async (ids: readonly string[]) => {
    if (!client || !ids.length) return
    setRefreshing(new Set(ids))
    try {
      const results = await client.browsers.refreshPoolSources({ ids: [...ids] })
      for (const result of results) {
        const name = sources.find((source) => source.id === result.id)?.name ?? ''
        if (result.ok) sourceSyncToast(t, name, result)
        else toast.add({ ...errorToast, title: t('订阅“{name}”更新失败', { name }), description: t(result.error ?? '更新失败') })
      }
    } catch (cause) {
      toast.add({ ...errorToast, title: t('更新失败'), description: t(errorText(cause)) })
    } finally {
      try {
        await onChanged()
      } finally {
        setRefreshing(new Set())
      }
    }
  }

  const remove = async (source: ProxyPoolSource) => {
    setWorking(true)
    try {
      const { removed, kept } = await workspace.proxyPool.sources.remove({ id: source.id })
      if (editingId === source.id) onEditingChange(null)
      toast.add({
        type: 'success',
        title: t('已删除订阅“{name}”', { name: source.name }),
        description: [removed ? t('删除了 {count} 个代理', { count: removed }) : '', kept ? t('{count} 个在用的代理已保留', { count: kept }) : '']
          .filter(Boolean).join('，') || undefined,
      })
      await onChanged()
    } catch (cause) {
      toast.add({ ...errorToast, title: t('删除失败'), description: t(errorText(cause)) })
    } finally {
      setWorking(false)
    }
  }

  return (
    <>
      {editingSource ? (
        <SavedSourceEditor
          key={editingSource.id}
          source={editingSource}
          entries={entries}
          groups={groups}
          onChanged={onChanged}
          onBack={() => onEditingChange(null)}
          onRequestDelete={setDeleting}
          onStateChange={onStateChange}
        />
      ) : (
        <SavedSourcesList
          sources={sources}
          refreshing={refreshing}
          busy={listBusy}
          onEdit={onEditingChange}
          onRefresh={(ids) => void refresh(ids)}
          onRequestDelete={setDeleting}
          onClose={onClose}
          onStateChange={onStateChange}
        />
      )}

      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('删除订阅“{name}”？', { name: deleting?.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('它导入的代理里，没有配置在用的一起删除；在用的保留下来，不再随订阅更新。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const target = deleting
                setDeleting(null)
                if (target) void remove(target)
              }}
            >
              {t('删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
