import { useState, type ReactNode } from 'react'
import { BrushCleaningIcon, Trash2Icon } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAccount } from '@/providers/account-provider'
import type { StorageAreaId, StorageItem } from '@solipaw/api/desktop'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@solipaw/ui/components/alert-dialog'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Card, CardContent, CardHeader, CardTitle } from '@solipaw/ui/components/card'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@solipaw/ui/components/tabs'
import { toast } from '@solipaw/ui/components/toast'
import { cn } from '@solipaw/ui/lib/utils'
import {
  HeadCheckbox, ListBody, ListCell, ListFrame, ListHead, ListHeader, ListRow, ListTable, RowCheckbox, SelectionToolbar, ToolbarButton,
  hide, useListSelection,
} from '@/components/list-table'
import { useLocale } from '@/i18n/locale-provider'
import { useCore, useCoreQuery, useDesktop } from '@/providers/desktop-provider'
import { formatBytes } from '@/features/fingerprints/_lib/fingerprint-format'
import { SettingsPageHeader } from './settings-page-header'
import { SyncConflicts } from './sync-conflicts'

type Translate = (source: string, values?: Record<string, string | number>) => string


/** 总览条里各类的名字和颜色：大的几类各一种颜色，零碎的几类共用灰色。 */
const AREAS: { id: StorageAreaId; label: string; color: string }[] = [
  { id: 'profiles', label: '浏览器用户目录', color: 'bg-chart-1' },
  { id: 'kernels', label: '浏览器内核', color: 'bg-chart-3' },
  { id: 'client', label: '客户端缓存', color: 'bg-chart-4' },
  { id: 'legacy', label: '旧版本数据', color: 'bg-chart-5' },
  { id: 'extensions', label: '扩展缓存', color: 'bg-muted-foreground/40' },
  { id: 'temporary', label: '临时文件', color: 'bg-muted-foreground/40' },
  { id: 'logs', label: '日志', color: 'bg-muted-foreground/40' },
  { id: 'other', label: '其他', color: 'bg-muted-foreground/40' },
]


function useArea(area: StorageAreaId) {
  return useCoreQuery((core) => core.storage.overview({ area }), [area])
}
type AreaQuery = ReturnType<typeof useArea>

function errorText(cause: unknown, t: Translate) {
  return t(cause instanceof Error ? cause.message : '本机服务暂时不可用')
}

export function StorageSettings() {
  const { t } = useLocale()
  const navigate = useNavigate()
  const { location } = useAccount()
  const cloud = location === 'cloud'
  const requested = useSearchParams()[0].get('tab')
  const tab = cloud && requested === 'sync' ? 'sync' : 'device'
  const queries = {
    profiles: useArea('profiles'),
    kernels: useArea('kernels'),
    extensions: useArea('extensions'),
    temporary: useArea('temporary'),
    client: useArea('client'),
    logs: useArea('logs'),
    legacy: useArea('legacy'),
    other: useArea('other'),
  } satisfies Record<StorageAreaId, AreaQuery>
  const header = <SettingsPageHeader title={t('存储空间')} description={t(cloud ? '管理本机浏览器数据与配置同步冲突。' : '管理本机浏览器资料和缓存。')} />
  return (
    <section className="space-y-5" aria-labelledby="settings-heading">
      {header}
      <Tabs value={tab} onValueChange={(next) => navigate(next === 'sync' ? '/settings/storage?tab=sync' : '/settings/storage', { replace: true })} className="gap-5">
        <TabsList>
          <TabsTrigger value="device">{t('本机磁盘')}</TabsTrigger>
          {cloud && <TabsTrigger value="sync">{t('同步冲突')}</TabsTrigger>}
        </TabsList>
        <TabsContent value="device" className="space-y-5">
          <SummaryCard queries={queries} />
          <ProfilesCard query={queries.profiles} />
          <OtherAreasCard queries={queries} />
        </TabsContent>
        {cloud && <TabsContent value="sync"><SyncConflicts /></TabsContent>}
      </Tabs>
    </section>
  )
}

function SummaryCard({ queries }: { queries: Record<StorageAreaId, AreaQuery> }) {
  const { t } = useLocale()
  const loaded = AREAS.map((area) => ({ ...area, data: queries[area.id].data })).filter((area) => area.data && area.data.bytes > 0)
  const total = loaded.reduce((sum, area) => sum + area.data!.bytes, 0)
  const pending = AREAS.some((area) => queries[area.id].status === 'loading')
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tabular-nums">{formatBytes(total)}</span>
          {pending ? <Spinner className="size-4" aria-label={t('统计中…')} /> : null}
        </div>
        <div className="bg-muted flex h-2.5 overflow-hidden rounded-full" aria-hidden="true">
          {total > 0 && loaded.map((area) => (
            <div key={area.id} className={cn(area.color, 'h-full')} style={{ width: `${(area.data!.bytes / total) * 100}%` }} />
          ))}
        </div>
        <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {loaded.map((area) => (
            <li key={area.id} className="flex items-center gap-1.5">
              <span className={cn(area.color, 'size-2 rounded-full')} />
              {t(area.label)}
              <span className="tabular-nums">{formatBytes(area.data!.bytes)}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

/** 一类的卡片头：名字、大小、右边的操作。 */
function AreaHeader({ title, query, extra, children }: { title: string; query: AreaQuery; extra?: ReactNode; children?: ReactNode }) {
  return (
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
      <div className="flex items-baseline gap-2">
        <CardTitle>{title}</CardTitle>
        <span className="text-muted-foreground text-sm tabular-nums">
          {query.data ? formatBytes(query.data.bytes) : query.status === 'loading' ? '…' : ''}
        </span>
        {extra}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </CardHeader>
  )
}

function useClear(onDone: (area: StorageAreaId) => void) {
  const { t } = useLocale()
  const { client } = useCore()
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (key: string, input: { area: StorageAreaId; ids?: string[]; mode?: 'cache' | 'remove' }) => {
    if (!client) return
    setBusy(key)
    try {
      const result = await client.storage.clear(input)
      toast.add({
        type: 'success',
        title: result.skipped
          ? t('已释放 {size}，{count} 项正在使用，已跳过', { size: formatBytes(result.bytes), count: result.skipped })
          : t('已释放 {size}', { size: formatBytes(result.bytes) }),
      })
    } catch (cause) {
      toast.add({ type: 'error', title: t('清理失败'), description: errorText(cause, t) })
    } finally {
      setBusy(null)
      onDone(input.area)
    }
  }
  return { busy, run }
}

/** 会丢东西的操作先确认。 */
function ConfirmDialog({ open, title, description, action, onConfirm, onClose }: {
  open: boolean
  title: string
  description: string
  action: string
  onConfirm(): void
  onClose(): void
}) {
  const { t } = useLocale()
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => { onClose(); onConfirm() }}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function dateText(at: number | null, locale: string) {
  return at ? new Date(at).toLocaleDateString(locale, { month: 'numeric', day: 'numeric' }) : ''
}

function profileName(item: StorageItem, t: Translate) {
  switch (item.kind) {
    case 'otherAccount': return t('其他账号的浏览器数据')
    case 'unknownBrowser': return t('已删除的配置')
    default: return item.name || t('未命名')
  }
}
const kindLabels: Partial<Record<StorageItem['kind'], string>> = {
  config: '配置管理',
}

function ProfilesCard({ query }: { query: AreaQuery }) {
  const { t, locale } = useLocale()
  const { busy, run } = useClear(query.refresh)
  const items = query.data?.items ?? []
  const selection = useListSelection(items.map((item) => item.id))
  const [confirm, setConfirm] = useState<StorageItem[] | null>(null)
  const chosen = items.filter((item) => selection.has(item.id))
  const removable = chosen.filter((item) => !item.inUse)
  const backedUp = confirm?.filter((item) => item.synced && item.cookieSnapshotAt !== undefined).length ?? 0
  return (
    <Card>
      <AreaHeader title={t('浏览器用户目录')} query={query}
        extra={query.data?.reclaimable ? <span className="text-muted-foreground text-sm tabular-nums">{t('缓存 {size}', { size: formatBytes(query.data.reclaimable) })}</span> : null}>
        <Button variant="outline" disabled={!query.data?.reclaimable || busy !== null} aria-busy={busy === 'cache'}
          onClick={() => void run('cache', { area: 'profiles', mode: 'cache' })}>
          {busy === 'cache' && <Spinner />}{t('清理缓存')}
        </Button>
      </AreaHeader>
      <CardContent>
        {query.status === 'error' ? <p className="text-muted-foreground text-sm">{query.error}</p> : null}
        {items.length ? (
          <ListFrame toolbar={selection.some ? (
            <SelectionToolbar label={t('已选 {count}', { count: selection.chosen.length })} onClear={selection.clear}>
              <ToolbarButton icon={<BrushCleaningIcon />} label={t('清理缓存')} disabled={busy !== null}
                onClick={() => {
                  const ids = selection.chosen
                  selection.clear()
                  void run('cache', { area: 'profiles', ids, mode: 'cache' })
                }} />
              <ToolbarButton destructive icon={<Trash2Icon />} label={t('删除')} count={removable.length} disabled={!removable.length || busy !== null}
                onClick={() => setConfirm(removable)} />
            </SelectionToolbar>
          ) : undefined}>
            <ListTable>
              <ListHeader>
                <ListHead className="w-10"><HeadCheckbox label={t('全选')} all={selection.all} some={selection.some} onChange={(checked) => selection.select(items.map((item) => item.id), checked)} /></ListHead>
                <ListHead>{t('名称')}</ListHead>
                <ListHead className={hide.lg}>{t('最后使用')}</ListHead>
                <ListHead className={cn(hide.md, 'text-right')}>{t('缓存')}</ListHead>
                <ListHead className="text-right">{t('大小')}</ListHead>
              </ListHeader>
              <ListBody>
                {items.map((item) => {
                  const kind = kindLabels[item.kind]
                  return (
                    <ListRow key={item.id} selected={selection.has(item.id)} onToggle={() => selection.toggle(item.id)}>
                      <ListCell><RowCheckbox label={profileName(item, t)} checked={selection.has(item.id)} onChange={() => selection.toggle(item.id)} /></ListCell>
                      <ListCell className="max-w-0 w-full">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className={cn('truncate', (item.kind === 'unknownBrowser' || item.kind === 'otherAccount') && 'text-muted-foreground')}>{profileName(item, t)}</span>
                          {kind ? <Badge variant="outline">{t(kind)}</Badge> : null}
                          {item.inUse ? <Badge variant="secondary">{t('打开中')}</Badge> : null}
                          {item.synced && (
                            <Badge variant="outline">
                              {item.cookieSnapshotAt
                                ? t('Cookie 快照 {date}', { date: dateText(item.cookieSnapshotAt, locale) })
                                : t('Cookie 同步已开启')}
                            </Badge>
                          )}
                        </div>
                      </ListCell>
                      <ListCell className={cn(hide.lg, 'text-muted-foreground tabular-nums')}>{dateText(item.at, locale)}</ListCell>
                      <ListCell className={cn(hide.md, 'text-muted-foreground text-right tabular-nums')}>{formatBytes(item.cacheBytes ?? 0)}</ListCell>
                      <ListCell className="text-right tabular-nums">{formatBytes(item.bytes)}</ListCell>
                    </ListRow>
                  )
                })}
              </ListBody>
            </ListTable>
          </ListFrame>
        ) : null}
      </CardContent>
      <ConfirmDialog
        open={confirm !== null}
        title={t('删除 {count} 个浏览器用户目录？', { count: confirm?.length ?? 0 })}
        description={t('本机登录状态、网站数据和缓存将被删除。所选目录中有 {count} 个已开启 Cookie 同步且有云端 Cookie 快照。未上传的更改可能丢失。', { count: backedUp })}
        action={t('删除')}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          const ids = confirm?.map((item) => item.id) ?? []
          selection.clear()
          void run('remove', { area: 'profiles', ids, mode: 'remove' })
        }}
      />
    </Card>
  )
}

// ---- 其余几类 ----

function OtherAreasCard({ queries }: { queries: Record<StorageAreaId, AreaQuery> }) {
  const { t } = useLocale()
  const { bridge } = useDesktop()
  const { busy, run } = useClear((area) => queries[area].refresh())
  const [clientBusy, setClientBusy] = useState(false)
  const [confirmLegacy, setConfirmLegacy] = useState(false)
  const clearClient = async () => {
    if (!bridge?.clearCache) return
    setClientBusy(true)
    try {
      const before = queries.client.data?.bytes ?? 0
      await bridge.clearCache()
      queries.client.refresh()
      toast.add({ type: 'success', title: t('已释放 {size}', { size: formatBytes(before) }) })
    } catch (cause) {
      toast.add({ type: 'error', title: t('清理失败'), description: errorText(cause, t) })
    } finally {
      setClientBusy(false)
    }
  }
  const clearButton = (area: StorageAreaId, label = t('清理')) => {
    const data = queries[area].data
    return (
      <Button variant="outline" size="sm" disabled={!data?.reclaimable || busy !== null} aria-busy={busy === area}
        onClick={() => void run(area, { area })}>
        {busy === area && <Spinner />}{label}
      </Button>
    )
  }
  const legacy = queries.legacy.data
  const other = queries.other.data
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <AreaRow label={t('浏览器内核')} query={queries.kernels}
          note={queries.kernels.data?.reclaimable ? t('旧构建 {size}', { size: formatBytes(queries.kernels.data.reclaimable) }) : undefined}>
          <Button variant="ghost" size="sm" nativeButton={false} render={<Link to="/settings/browsers" />}>{t('管理')}</Button>
          {clearButton('kernels', t('清理旧构建'))}
        </AreaRow>
        <AreaRow label={t('扩展缓存')} query={queries.extensions}>{clearButton('extensions')}</AreaRow>
        <AreaRow label={t('临时文件')} query={queries.temporary}>{clearButton('temporary')}</AreaRow>
        {bridge?.clearCache ? (
          <AreaRow label={t('客户端缓存')} query={queries.client}>
            <Button variant="outline" size="sm" disabled={!queries.client.data?.bytes || clientBusy} aria-busy={clientBusy} onClick={() => void clearClient()}>
              {clientBusy && <Spinner />}{t('清理')}
            </Button>
          </AreaRow>
        ) : null}
        <AreaRow label={t('日志')} query={queries.logs}>{clearButton('logs')}</AreaRow>
        {legacy?.bytes ? (
          <AreaRow label={t('旧版本数据')} query={queries.legacy}>
            <Button variant="outline" size="sm" disabled={busy !== null} aria-busy={busy === 'legacy'} onClick={() => setConfirmLegacy(true)}>
              {busy === 'legacy' && <Spinner />}{t('删除')}
            </Button>
          </AreaRow>
        ) : null}
        {other?.bytes ? <AreaRow label={t('其他')} query={queries.other} /> : null}
      </CardContent>
      <ConfirmDialog
        open={confirmLegacy}
        title={t('删除旧版本数据？')}
        description={t('旧版本客户端留下的 {count} 项，当前版本已不再使用。', { count: legacy?.items?.length ?? 0 })}
        action={t('删除')}
        onClose={() => setConfirmLegacy(false)}
        onConfirm={() => void run('legacy', { area: 'legacy' })}
      />
    </Card>
  )
}

function AreaRow({ label, query, note, children }: { label: string; query: AreaQuery; note?: string; children?: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex min-h-8 flex-wrap items-center justify-between gap-3">
      <div className="flex items-baseline gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground tabular-nums">{query.data ? formatBytes(query.data.bytes) : query.status === 'loading' ? '…' : ''}</span>
        {note ? <span className="text-muted-foreground tabular-nums">{note}</span> : null}
      </div>
      {children ? <div className="flex items-center gap-2">{children}</div> : null}
    </div>
  )
}
