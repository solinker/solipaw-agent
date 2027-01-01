import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CpuIcon, FolderInputIcon, LinkIcon, PencilIcon, PlusIcon, RefreshCwIcon, RssIcon, Settings2Icon, Trash2Icon, WifiIcon,
} from 'lucide-react'
import { needsProxyCore, type ProxyPoolEntry, type ProxyPoolRef } from '@solipaw/contracts'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle,
} from '@solipaw/ui/components/alert-dialog'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Progress } from '@solipaw/ui/components/progress'
import { Spinner } from '@solipaw/ui/components/spinner'
import { toast } from '@solipaw/ui/components/toast'
import { cn } from '@solipaw/ui/lib/utils'
import {
  HeadCheckbox, ListBody, ListCell, ListEmpty, ListFrame, ListHead, ListHeader, ListRow, ListTable, RowCheckbox, RowIconButton,
  SelectionToolbar, ToolbarButton, useListSelection,
} from '@/components/list-table'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from '@/providers/desktop-provider'
import { useWorkspace } from '@/providers/desktop-provider'
import { Page } from '@/components/page-layout'
import type { ProxySetupRequest } from '../../_components/proxy-setup'
import { StatusPill } from '../../_components/workbench-ui'
import { FilterMenu, ListQueryBar, type FilterOption } from '../../_components/list-query'
import { useProxyPool } from '../../_hooks/use-proxy-pool'
import { errorToast, useErrorToast } from '@/hooks/use-error-toast'
import { formatDateTime } from '../../fingerprints/_lib/fingerprint-format'
import { useProxyCore } from '../_hooks/use-proxy-core'
import {
  filterProxies, fraudLevel, MANUAL, proxyKind, proxyStatus, splitServer, UNGROUPED, type ProxyKindFilter, type ProxyStatusFilter,
} from '../_lib/proxy-pool-view'
import { ProxyChainDialog } from './proxy-chain-dialog'
import { ProxyCheckSettingsDialog } from './proxy-check-settings-dialog'
import { ProxyEditDialog } from './proxy-edit-dialog'
import { errorText } from './proxy-form-parts'
import { ProxyGroupDialog } from './proxy-group-dialog'

/** 列按表格宽度逐列显示（容器查询），和扩展中心一样不出横向滚动条：先藏使用中，再藏 IP 质量、出口、来源、分组。 */
const columns = {
  group: 'hidden @min-[560px]:table-cell',
  source: 'hidden @min-[1080px]:table-cell',
  exit: 'hidden @min-[720px]:table-cell',
  quality: 'hidden @min-[860px]:table-cell',
  used: 'hidden @min-[960px]:table-cell',
}
const CHECK_CHUNK = 20
const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1)

function StatusCell({ entry, checking, now }: { entry: ProxyPoolEntry; checking: boolean; now: number }) {
  const { t, locale } = useLocale()
  if (checking) return <span className="text-muted-foreground flex items-center gap-1.5 text-xs"><Spinner className="size-3" />{t('检测中…')}</span>
  const status = proxyStatus(entry, now)
  const title = entry.check ? t('检测于 {time}', { time: formatDateTime(entry.check.checkedAt, locale) }) : undefined
  if (status === 'ok' || (entry.check?.ok && status === 'unchecked'))
    return (
      <span title={title} className={cn('inline-flex items-center gap-1.5 text-xs tabular-nums', status === 'ok' ? 'text-foreground' : 'text-muted-foreground')}>
        <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', status === 'ok' ? 'bg-success' : 'bg-muted-foreground/45')} />
        {t('{ms} 毫秒', { ms: entry.check!.latencyMs ?? 0 })}
      </span>
    )
  if (entry.check && !entry.check.ok)
    return (
      <span className="text-destructive inline-flex max-w-full items-center gap-1.5 text-xs" title={`${title ?? ''}\n${entry.check.error ?? ''}`}>
        <span aria-hidden="true" className="bg-destructive size-1.5 shrink-0 rounded-full" />
        <span className="truncate">{t(status === 'failed' ? '不可用' : '上次不可用')}</span>
      </span>
    )
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
      <span aria-hidden="true" className="bg-muted-foreground/35 size-1.5 shrink-0 rounded-full" />
      {t('未检测')}
    </span>
  )
}

function QualityCell({ entry }: { entry: ProxyPoolEntry }) {
  const { t } = useLocale()
  const quality = entry.quality
  if (!quality) return <span className="text-muted-foreground">-</span>
  const level = fraudLevel(quality.fraudScore)
  return (
    <span className="flex flex-wrap items-center gap-1.5" title={quality.org}>
      <Badge
        variant="outline"
        className={cn(
          level === 'low' && 'border-success/30 bg-success/10 text-success',
          level === 'medium' && 'border-warning/35 bg-warning/10 text-warning',
          level === 'high' && 'border-destructive/30 bg-destructive/10 text-destructive'
        )}
      >
        {t('欺诈分 {score}', { score: quality.fraudScore })}
      </Badge>
      <span className="text-muted-foreground text-xs">{t(quality.residential ? '住宅' : '机房')}</span>
    </span>
  )
}

/** 节点和链式代理要用代理内核：没装好时在列表上面说明，可以先下载；下载中显示进度。 */
function ProxyCoreNotice({ needed }: { needed: number }) {
  const { t } = useLocale()
  const core = useProxyCore()
  const [installing, setInstalling] = useState(false)
  const state = core.state
  if (!needed || !state || state.status === 'ready') return null
  const install = async () => {
    setInstalling(true)
    try {
      await core.install()
      toast.add({ type: 'success', title: t('代理内核已安装') })
    } catch (cause) {
      toast.add({ ...errorToast, title: t('代理内核下载失败'), description: t(errorText(cause)) })
    } finally {
      setInstalling(false)
    }
  }
  const downloading = state.status === 'downloading'
  return (
    <div className="bg-muted/40 flex flex-wrap items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm">
      <CpuIcon className="text-muted-foreground size-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        <p>
          {t('{count} 个节点或链式代理需要代理内核（mihomo {version}），第一次检测或启动时会自动下载，约 20 MB。', {
            count: needed, version: state.version,
          })}
        </p>
        {downloading && (
          <div className="flex items-center gap-2">
            <Progress className="h-1.5 max-w-64 flex-1" value={state.total ? (state.received / state.total) * 100 : null} />
            <span className="text-muted-foreground text-xs tabular-nums">
              {state.total ? `${megabytes(state.received)} / ${megabytes(state.total)} MB` : `${megabytes(state.received)} MB`}
            </span>
          </div>
        )}
        {state.status === 'failed' && <p className="text-destructive text-xs">{t('上次下载失败：{error}', { error: t(state.error) })}</p>}
      </div>
      {!downloading && (
        <Button size="sm" variant="outline" disabled={installing} onClick={() => void install()}>
          {installing && <Spinner />}{t(state.status === 'failed' ? '重新下载' : '现在下载')}
        </Button>
      )}
    </div>
  )
}

/**
 * 代理配置（docs/proxy-pool-design.md）：页头概览健康胶囊和页面操作（刷新、添加；检测和检测设置在多选工具栏里，全选后可检测全部；订阅在“添加代理”的
 * “订阅导入”里）+ 统一查询栏（状态、类型、
 * 分组、来源多选筛选）+ 多选浮动工具栏（检测、移到分组、前置代理、删除）与行尾操作。
 */
export function ProxyPoolManager({ setup }: { setup: ProxySetupRequest | null }) {
  const workspace = useWorkspace()
  const { t } = useLocale()
  const { client } = useCore()
  const pool = useProxyPool(true, true)
  const [query, setQuery] = useState('')
  const [groupFilter, setGroupFilter] = useState<string[]>([])
  const [statusFilter, setStatusFilter] = useState<ProxyStatusFilter[]>([])
  const [kindFilter, setKindFilter] = useState<ProxyKindFilter[]>([])
  const [sourceFilter, setSourceFilter] = useState<string[]>([])
  const [now, setNow] = useState(() => Date.now())
  const [dialog, setDialog] = useState<
    | { kind: 'proxy'; entry?: ProxyPoolEntry; group?: string }
    | { kind: 'group'; ids?: string[] }
    | null
  >(setup ? { kind: setup.kind } : null)
  const [chaining, setChaining] = useState<string[] | null>(null)
  const [deleting, setDeleting] = useState<string[] | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set())
  const [working, setWorking] = useState(false)
  const confirmCancel = useRef<HTMLButtonElement>(null)
  useErrorToast(pool.error ? '读取代理配置失败' : '', pool.error)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const counts = useMemo(() => {
    const result = { all: pool.entries.length, ok: 0, failed: 0, unchecked: 0, missing: 0, native: 0, node: 0, chain: 0 }
    for (const entry of pool.entries) {
      result[proxyStatus(entry, now)] += 1
      result[proxyKind(entry)] += 1
      if (entry.source?.missing) result.missing += 1
    }
    return result
  }, [pool.entries, now])
  const groupCounts = useMemo(() => {
    const map = new Map<string, number>()
    let ungrouped = 0
    for (const entry of pool.entries) {
      if (entry.group) map.set(entry.group, (map.get(entry.group) ?? 0) + 1)
      else ungrouped += 1
    }
    return { map, ungrouped }
  }, [pool.entries])

  // 选过的分组、订阅被删掉后不再参与筛选
  const groupValues = useMemo(() => groupFilter.filter((name) => name === UNGROUPED || pool.groups.includes(name)), [groupFilter, pool.groups])
  const sourceValues = useMemo(
    () => sourceFilter.filter((id) => id === MANUAL || pool.sources.some((source) => source.id === id)), [sourceFilter, pool.sources])
  const visible = useMemo(
    () => filterProxies(pool.entries, { query, groups: groupValues, statuses: statusFilter, kinds: kindFilter, sources: sourceValues, now }),
    [pool.entries, query, groupValues, statusFilter, kindFilter, sourceValues, now])
  const byId = useMemo(() => new Map(pool.entries.map((entry) => [entry.id, entry])), [pool.entries])
  const sourceNames = useMemo(() => new Map(pool.sources.map((source) => [source.id, source.name])), [pool.sources])
  const selection = useListSelection(
    visible.map((entry) => entry.id), `${query}\n${groupValues.join()}\n${statusFilter.join()}\n${kindFilter.join()}\n${sourceValues.join()}`)
  const chosen = selection.chosen.flatMap((id) => byId.get(id) ?? [])
  const busy = working || checking.size > 0
  const coreNeeded = useMemo(() => pool.entries.filter(needsProxyCore).length, [pool.entries])

  const closeDialog = (selection?: ProxyPoolRef) => {
    setDialog(null)
    setup?.finish(selection)
  }
  // 从配置草稿来时，关闭后由恢复的编辑器读取列表。
  const reloadList = () => setup ? undefined : pool.reload()
  const check = async (ids: readonly string[]) => {
    if (!client || !ids.length) return
    setChecking((current) => new Set([...current, ...ids]))
    let failed = 0
    let error = ''
    try {
      for (let start = 0; start < ids.length; start += CHECK_CHUNK) {
        const chunk = ids.slice(start, start + CHECK_CHUNK)
        try {
          const results = await client.browsers.checkPoolProxies({ ids: [...chunk] })
          failed += results.filter((result) => !result.ok).length
        } catch (cause) {
          error = errorText(cause)
          break
        } finally {
          setChecking((current) => new Set([...current].filter((id) => !chunk.includes(id))))
          await reloadList()
          setNow(Date.now())
        }
      }
    } finally {
      setChecking(new Set())
    }
    if (error) toast.add({ ...errorToast, title: t('检测失败'), description: t(error) })
    else if (failed) toast.add({ type: 'warning', title: t('{count} 个代理不可用', { count: failed }) })
  }
  const run = async (work: () => Promise<void>) => {
    setWorking(true)
    try {
      await work()
    } finally {
      setWorking(false)
      await reloadList()
    }
  }
  const move = (ids: string[], target: string | null) => run(async () => {
    try {
      await workspace.proxyPool.move({ ids, group: target })
      closeDialog(target ? { kind: 'group', group: target } : undefined)
      toast.add({ type: 'success', title: t('已移动 {count} 个代理', { count: ids.length }) })
    } catch (cause) {
      toast.add({ ...errorToast, title: t('移动失败'), description: t(errorText(cause)) })
    }
  })
  const chain = (ids: string[], upstreamId: string | null) => run(async () => {
    try {
      const { updated } = await workspace.proxyPool.chain({ ids, upstreamId })
      setChaining(null)
      toast.add({ type: 'success', title: t(upstreamId ? '已为 {count} 个代理设置前置代理' : '已去掉 {count} 个代理的前置代理', { count: updated }) })
    } catch (cause) {
      toast.add({ ...errorToast, title: t('设置失败'), description: t(errorText(cause)) })
    }
  })
  const remove = (ids: string[]) => run(async () => {
    try {
      const { removed } = await workspace.proxyPool.remove({ ids })
      selection.clear()
      toast.add({ type: 'success', title: t('已删除 {count} 个代理', { count: removed }) })
    } catch (cause) {
      toast.add({ ...errorToast, title: t('删除失败'), description: t(errorText(cause)) })
    }
  })

  const statusOptions: FilterOption<ProxyStatusFilter>[] = [
    { value: 'ok', label: '可用', count: counts.ok, dot: 'bg-success' },
    { value: 'failed', label: '不可用', count: counts.failed, dot: 'bg-destructive' },
    { value: 'unchecked', label: '未检测', count: counts.unchecked, dot: 'bg-muted-foreground/45' },
    ...(counts.missing ? [{ value: 'missing' as const, label: '订阅已移除', count: counts.missing, dot: 'bg-warning' }] : []),
  ]
  const kindOptions: FilterOption<ProxyKindFilter>[] = [
    { value: 'native', label: 'HTTP / SOCKS', count: counts.native },
    { value: 'node', label: '节点', count: counts.node },
    { value: 'chain', label: '链式代理', count: counts.chain },
  ]
  const groupOptions: FilterOption<string>[] = [
    { value: UNGROUPED, label: '未分组', count: groupCounts.ungrouped },
    ...pool.groups.map((name) => ({ value: name, label: name, translate: false, count: groupCounts.map.get(name) ?? 0 })),
  ]
  const sourceOptions: FilterOption<string>[] = [
    { value: MANUAL, label: '手动添加', count: pool.entries.filter((entry) => !entry.source).length },
    ...pool.sources.map((source) => ({ value: source.id, label: source.name, translate: false, count: source.count })),
  ]
  const hasFilter = Boolean(query.trim() || groupValues.length || statusFilter.length || kindFilter.length || sourceValues.length)
  const inUse = chosen.filter((entry) => entry.usedBy > 0).length
  const chosenIds = new Set(chosen.map((entry) => entry.id))
  // 被批外的代理当前置的不能删。
  const chainedOutside = chosen.filter((entry) => entry.chainedBy > 0 &&
    pool.entries.some((other) => other.upstreamId === entry.id && !chosenIds.has(other.id))).length
  return (
    <Page
      title="代理配置"
      titleMeta={
        pool.loaded ? (
          <>
            <StatusPill>{t('{count} 个代理', { count: counts.all })}</StatusPill>
            {counts.ok > 0 ? <StatusPill tone="success" dot="bg-success">{t('{count} 可用', { count: counts.ok })}</StatusPill> : null}
            {counts.failed > 0 ? <StatusPill tone="destructive" dot="bg-destructive">{t('{count} 不可用', { count: counts.failed })}</StatusPill> : null}
          </>
        ) : undefined
      }
      fill
      actions={<>
        <Button variant="ghost" size="icon-sm" aria-label={t('刷新')} title={t('刷新')} disabled={pool.loading}
          aria-busy={pool.loading} onClick={() => void pool.reload()}>
          <RefreshCwIcon className={pool.loading ? 'animate-spin' : undefined} />
        </Button>
        <Button size="sm" disabled={working} onClick={() => setDialog({ kind: 'proxy' })}>
          <PlusIcon />{t('添加代理')}
        </Button>
      </>}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <ProxyCoreNotice needed={coreNeeded} />
        <ListQueryBar
          label="查询代理"
          placeholder="搜索名称、地址或出口 IP"
          query={query}
          onQueryChange={setQuery}
          hasFilter={hasFilter}
          onReset={() => {
            setQuery('')
            setGroupFilter([])
            setStatusFilter([])
            setKindFilter([])
            setSourceFilter([])
          }}
          filters={<>
            <FilterMenu label="状态" values={statusFilter} options={statusOptions} onChange={setStatusFilter} />
            <FilterMenu label="类型" values={kindFilter} options={kindOptions} onChange={setKindFilter} />
            <FilterMenu label="分组" values={groupValues} options={groupOptions} onChange={setGroupFilter} />
            {pool.sources.length > 0 && <FilterMenu label="来源" values={sourceValues} options={sourceOptions} onChange={setSourceFilter} />}
          </>}
        />
        <ListFrame
          fill
          empty={!visible.length}
          toolbar={chosen.length > 0 && (
            <SelectionToolbar
              label={t('已选 {count}', { count: chosen.length })}
              onClear={selection.clear}
            >
              <ToolbarButton icon={<WifiIcon />} label={t('检测')} disabled={busy}
                onClick={() => void check(chosen.map((entry) => entry.id))} />
              <ToolbarButton icon={<Settings2Icon />} label={t('设置')} title={t('检测设置')} onClick={() => setSettingsOpen(true)} />
              <ToolbarButton icon={<FolderInputIcon />} label={t('分组')} title={t('移到分组')} disabled={busy}
                onClick={() => setDialog({ kind: 'group', ids: chosen.map((entry) => entry.id) })} />
              <ToolbarButton icon={<LinkIcon />} label={t('前置')} title={t('前置代理')} disabled={busy}
                onClick={() => setChaining(chosen.map((entry) => entry.id))} />
              {/* 在用的或被批外代理当前置的不能删：按钮照常可点，点了说明原因。 */}
              <ToolbarButton icon={<Trash2Icon />} label={t('删除')} destructive disabled={busy}
                onClick={() => {
                  const blocked = inUse ? t('有 {count} 个在用，不能删除', { count: inUse })
                    : chainedOutside ? t('有 {count} 个是别的代理的前置代理，不能删除', { count: chainedOutside }) : ''
                  if (blocked) toast.add({ ...errorToast, title: blocked })
                  else setDeleting(chosen.map((entry) => entry.id))
                }} />
            </SelectionToolbar>
          )}
        >
          <ListTable className="table-fixed min-w-[360px]" aria-label={t('代理配置')}>
            <ListHeader sticky>
              <ListHead className="w-10 pl-3">
                <HeadCheckbox label={t('全选')} all={selection.all} some={selection.some} disabled={!visible.length}
                  onChange={(checked) => selection.select(visible.map((entry) => entry.id), checked)} />
              </ListHead>
              <ListHead className="min-w-56">{t('代理')}</ListHead>
              <ListHead className={`w-32 ${columns.group}`}>{t('分组')}</ListHead>
              <ListHead className={`w-32 ${columns.source}`}>{t('来源')}</ListHead>
              <ListHead className="w-28">{t('状态')}</ListHead>
              <ListHead className={`w-44 ${columns.exit}`}>{t('出口')}</ListHead>
              <ListHead className={`w-36 ${columns.quality}`}>{t('IP 质量')}</ListHead>
              <ListHead className={`w-24 ${columns.used}`}>{t('使用中')}</ListHead>
              <ListHead className="w-20 pr-3" aria-label={t('操作')} />
            </ListHeader>
            <ListBody>
              {visible.map((entry) => {
                const { scheme, address } = splitServer(entry.server)
                const upstream = entry.upstreamId ? byId.get(entry.upstreamId) : undefined
                return (
                  <ListRow key={entry.id} selected={selection.has(entry.id)} onToggle={() => selection.toggle(entry.id)}>
                    <ListCell className="py-2.5 pl-3">
                      <RowCheckbox label={t('选择 {name}', { name: entry.name })} checked={selection.has(entry.id)}
                        onChange={(checked) => selection.select([entry.id], checked)} />
                    </ListCell>
                    <ListCell className="py-2.5">
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-medium" title={entry.remark}>{entry.name}</span>
                          {entry.source?.missing && (
                            <Badge variant="outline" className="border-warning/35 bg-warning/10 text-warning shrink-0 font-normal">{t('订阅已移除')}</Badge>
                          )}
                          {entry.remark ? (
                            <span className="text-muted-foreground hidden truncate text-xs xl:inline" title={entry.remark}>
                              · {entry.remark}
                            </span>
                          ) : null}
                        </span>
                        <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
                          <Badge variant="outline" className="shrink-0 font-mono text-[0.6875rem]">{scheme}</Badge>
                          <span className="min-w-0 truncate font-mono">{entry.username ? `${entry.username}@${address}` : address}</span>
                        </span>
                        {entry.upstreamId && (
                          <span className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs" title={t('浏览器先连前置代理，再经它连这个代理')}>
                            <LinkIcon className="size-3 shrink-0" />
                            <span className="truncate">{t('经 {name}', { name: upstream?.name ?? t('已删除的代理') })}</span>
                          </span>
                        )}
                      </span>
                    </ListCell>
                    <ListCell className={`py-2.5 ${columns.group}`}>
                      {entry.group ? (
                        <Badge variant="secondary" className="max-w-full truncate font-normal">{entry.group}</Badge>
                      ) : <span className="text-muted-foreground">-</span>}
                    </ListCell>
                    <ListCell className={`py-2.5 ${columns.source}`}>
                      {entry.source ? (
                        <span className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
                          <RssIcon className="size-3 shrink-0" />
                          <span className="truncate">{sourceNames.get(entry.source.id) ?? t('订阅')}</span>
                        </span>
                      ) : <span className="text-muted-foreground text-xs">{t('手动')}</span>}
                    </ListCell>
                    <ListCell className="py-2.5"><StatusCell entry={entry} checking={checking.has(entry.id)} now={now} /></ListCell>
                    <ListCell className={`py-2.5 ${columns.exit}`}>
                      {entry.exit ? (
                        <div className="flex min-w-0 flex-col gap-0.5 tabular-nums">
                          <span className="truncate text-xs">{entry.exit.ip} · {entry.exit.country}</span>
                          <span className="text-muted-foreground truncate text-[length:var(--ui-caption-size)]">{entry.exit.timezone}</span>
                        </div>
                      ) : <span className="text-muted-foreground">-</span>}
                    </ListCell>
                    <ListCell className={`py-2.5 ${columns.quality}`}><QualityCell entry={entry} /></ListCell>
                    <ListCell className={`py-2.5 tabular-nums ${columns.used}`}>
                      {entry.usedBy ? (
                        <Badge variant="outline" className="font-normal">{t('{count} 个配置', { count: entry.usedBy })}</Badge>
                      ) : <span className="text-muted-foreground">-</span>}
                    </ListCell>
                    <ListCell className="py-2.5 pr-3 text-right">
                      <span className="inline-flex items-center gap-0.5">
                        <RowIconButton label={t('检测 {name}', { name: entry.name })} tip={t('检测')} disabled={busy || !client}
                          onClick={(event) => {
                            event.stopPropagation()
                            void check([entry.id])
                          }}>
                          <WifiIcon />
                        </RowIconButton>
                        <RowIconButton label={t('修改 {name}', { name: entry.name })} tip={t('修改')} disabled={working}
                          onClick={(event) => {
                            event.stopPropagation()
                            setDialog({ kind: 'proxy', entry })
                          }}>
                          <PencilIcon />
                        </RowIconButton>
                      </span>
                    </ListCell>
                  </ListRow>
                )
              })}
              {!visible.length && (
                <ListEmpty colSpan={9}>
                  {!pool.loaded ? <Spinner className="mx-auto" /> : t(pool.entries.length ? '没有匹配的代理' : '代理配置还是空的')}
                </ListEmpty>
              )}
            </ListBody>
          </ListTable>
        </ListFrame>
      </div>

      {dialog?.kind === 'proxy' && (
        <ProxyEditDialog
          entry={dialog.entry && (byId.get(dialog.entry.id) ?? dialog.entry)}
          entries={pool.entries}
          groups={pool.groups}
          sources={pool.sources}
          defaultGroup={dialog.group ?? (groupValues.length === 1 && groupValues[0] !== UNGROUPED ? (groupValues[0] ?? '') : '')}
          onSaved={(saved) => {
            closeDialog(setup?.kind === 'group'
              ? saved.group ? { kind: 'group', group: saved.group } : undefined
              : { kind: 'proxy', id: saved.id })
            toast.add({ type: 'success', title: t(dialog.entry ? '代理已修改' : '已添加代理') })
            // 新加的、改了连接的马上测一遍。
            if (!saved.check) void check([saved.id])
            else void reloadList()
          }}
          onImported={({ added, skipped }) => {
            closeDialog()
            toast.add({
              type: 'success',
              title: t('已导入 {count} 个代理', { count: added }),
              ...(skipped && { description: t('{count} 个已在代理配置里，已跳过', { count: skipped }) }),
            })
            void reloadList()
          }}
          onSourcesChanged={pool.reload}
          onClose={() => closeDialog()}
        />
      )}
      {dialog?.kind === 'group' && pool.loaded && (
        <ProxyGroupDialog
          ids={dialog.ids ?? 'new'}
          entries={pool.entries}
          groups={pool.groups}
          busy={working}
          onMove={(ids, target) => void move(ids, target)}
          onAddProxy={(group) => setDialog({ kind: 'proxy', group })}
          onClose={() => closeDialog()}
        />
      )}
      {chaining && (
        <ProxyChainDialog ids={chaining} entries={pool.entries} busy={working}
          onChain={(upstreamId) => void chain(chaining, upstreamId)} onClose={() => setChaining(null)} />
      )}
      {settingsOpen && <ProxyCheckSettingsDialog onClose={() => setSettingsOpen(false)} />}
      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent initialFocus={confirmCancel}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('删除 {count} 个代理？', { count: deleting?.length ?? 0 })}</AlertDialogTitle>
            <AlertDialogDescription>{t('删除后无法恢复，需要时重新添加。订阅里的节点下次更新时会再加进来。')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel ref={confirmCancel}>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => {
              const ids = deleting
              setDeleting(null)
              if (ids) void remove(ids)
            }}>
              {t('删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  )
}
