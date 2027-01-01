import { useAccount } from '@/providers/account-provider'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowUpCircleIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle,
} from '@solipaw/ui/components/alert-dialog'
import { Spinner } from '@solipaw/ui/components/spinner'
import { toast } from '@solipaw/ui/components/toast'
import {
  HeadCheckbox, InfoButton, ListBody, ListCell, ListEmpty, ListFrame, ListHead, ListHeader, ListRow, ListTable, RowCheckbox,
  SelectionToolbar, ToolbarButton, useListSelection,
} from '@/components/list-table'
import { useLocale } from '@/i18n/locale-provider'
import { useWorkspace } from '@/providers/desktop-provider'
import { ExtensionAddDialog } from '../../_components/extension-add-dialog'
import { StatusPill } from '../../_components/workbench-ui'
import { FilterMenu, ListQueryBar, type FilterOption } from '../../_components/list-query'
import { Page } from '@/components/page-layout'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'
import { errorToast, useErrorToast } from '@/hooks/use-error-toast'
import { useFingerprintBrowsers } from '../../fingerprints/_hooks/use-fingerprint-browsers'
import { formatBytes, formatDateTime } from '../../fingerprints/_lib/fingerprint-format'
import { useExtensionApply, type ApplyResult } from '../_hooks/use-extension-apply'
import { useExtensions } from '../_hooks/use-extensions'
import { extensionRef, type ExtensionChange, type ExtensionGroup } from '../_lib/extension-groups'
import { ConfigPickerDialog, type ConfigPick } from './config-picker-dialog'
import { ExtensionDetailSheet } from './extension-detail-sheet'
import { ExtensionIcon } from './extension-icon'

type Confirm =
  | { kind: 'uninstall'; group: ExtensionGroup; fingerprintIds: string[] }
  | { kind: 'delete'; extensionIds: string[]; title: string }

type UsageFilter = 'used' | 'outdated' | 'unused'

/** 扩展中心里一个扩展的详情地址；配置编辑器等别的页面也链到这里。 */
export const extensionHref = (chromeId: string) => `/extensions?id=${encodeURIComponent(chromeId)}`
/** 配置编辑器里这个配置的“扩展”分区（配置管理页读 `edit`、`section`）。 */
const configHref = (fingerprintId: string) => `/fingerprints?edit=${encodeURIComponent(fingerprintId)}&section=extensions`

const usageMatches = (value: UsageFilter, group: ExtensionGroup) =>
  value === 'used' ? group.configs.length > 0 : value === 'outdated' ? group.outdated > 0 : group.configs.length === 0

const columns = {
  version: 'hidden @min-[480px]:table-cell',
  used: 'hidden @min-[640px]:table-cell',
  size: 'hidden @min-[740px]:table-cell',
  created: 'hidden @min-[900px]:table-cell',
}

/**
 * 扩展中心（docs/fingerprint-extensions.md）：页头摘要胶囊 + 使用状态快捷筛选 + 统一图标框（`ExtensionIcon`）+ 多选悬浮工具栏与
 * 行尾详情入口；详情是右侧抽屉（`ExtensionDetailSheet`），由地址里的 `?id=<Chrome 扩展 ID>` 打开（`extensionHref`）。
 */
export function ExtensionsManager({ state }: { state: BrowserSettingsState }) {
  const workspace = useWorkspace()
  const local = useAccount().location === 'local'
  const { t, locale } = useLocale()
  const extensions = useExtensions(state.available)
  const apply = useExtensionApply(state)
  const browsers = useFingerprintBrowsers()
  const [query, setQuery] = useState('')
  const [usage, setUsage] = useState<UsageFilter[]>([])
  const [adding, setAdding] = useState(false)
  const [working, setWorking] = useState(false)
  const [installing, setInstalling] = useState<string[] | null>(null)
  const navigate = useNavigate()
  const detailId = useSearchParams()[0].get('id')
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const confirmCancel = useRef<HTMLButtonElement>(null)
  const busy = working || state.busy

  const counts = useMemo(() => {
    let used = 0
    let outdated = 0
    let unused = 0
    for (const group of extensions.groups) {
      if (group.configs.length > 0) used += 1
      else unused += 1
      if (group.outdated > 0) outdated += 1
    }
    return { all: extensions.groups.length, used, outdated, unused }
  }, [extensions.groups])

  const groups = useMemo(() => {
    const words = query.trim().toLowerCase()
    return extensions.groups.filter((group) => {
      if (usage.length && !usage.some((value) => usageMatches(value, group))) return false
      return !words || group.latest.name.toLowerCase().includes(words) || group.chromeId.includes(words)
    })
  }, [extensions.groups, query, usage])
  const byChromeId = useMemo(() => new Map(extensions.groups.map((group) => [group.chromeId, group])), [extensions.groups])
  const selection = useListSelection(groups.map((group) => group.chromeId), `${query}\n${usage.join()}`)
  const chosen = selection.chosen.flatMap((id) => byChromeId.get(id) ?? [])
  // 详情记下最后看到的那一组：扩展被删掉以后抽屉还用它播完收起动画。
  const found = detailId ? byChromeId.get(detailId) : undefined
  const [lastDetail, setLastDetail] = useState<ExtensionGroup | null>(null)
  if (found && found !== lastDetail) setLastDetail(found)
  const detail = found ?? (lastDetail && lastDetail.chromeId === detailId ? lastDetail : undefined)
  const detailGone = Boolean(detail && !found)
  const openDetail = (group: ExtensionGroup) => navigate(extensionHref(group.chromeId))
  const closeDetail = () => navigate('/extensions', { replace: true })
  // 链过来的扩展不在账号里（地址写错，或已被删掉）：提示并去掉参数。
  const missingDetail = extensions.loaded && Boolean(detailId) && !detail
  useEffect(() => {
    if (!missingDetail) return
    toast.add({ ...errorToast, title: t('扩展不存在或已被删除') })
    navigate('/extensions', { replace: true })
  }, [missingDetail, navigate, t])
  useErrorToast(extensions.error ? '读取扩展失败' : '', extensions.error)

  const report = (result: ApplyResult | null, done: string) => {
    if (!result) return
    if (result.saved.length)
      toast.add({
        type: 'success',
        title: t(done, { count: result.saved.length }),
        ...(result.saved.some((profile) => browsers.running.has(profile.id)) && {
          description: t('正在运行的浏览器关闭后重新打开才会使用新配置。'),
        }),
      })
    else if (!result.failed.length) toast.add({ type: 'success', title: t('配置都已是这样，没有改动') })
    const [first] = result.failed
    if (first)
      toast.add({ ...errorToast, title: t('{count} 个配置修改失败', { count: result.failed.length }), description: `${first.name}：${t(first.message)}` })
  }
  const run = async <T,>(work: () => Promise<T>) => {
    setWorking(true)
    try {
      return await work()
    } finally {
      await extensions.reload()
      setWorking(false)
    }
  }
  const applyEach = (jobs: { ids: string[]; change: ExtensionChange }[], done: string) => run(async () => {
    const total: ApplyResult = { saved: [], unchanged: 0, failed: [] }
    for (const job of jobs) {
      if (!job.ids.length) continue
      const result = await apply(job.ids, job.change)
      if (!result) return false
      total.saved.push(...result.saved)
      total.unchanged += result.unchanged
      total.failed.push(...result.failed)
    }
    report(total, done)
    return total.failed.length === 0
  })

  const install = (chromeIds: string[], fingerprintIds: string[]) => {
    const refs = chromeIds.flatMap((id) => { const group = byChromeId.get(id); return group ? [extensionRef(group.latest)] : [] })
    return applyEach([{ ids: fingerprintIds, change: { kind: 'install', extensions: refs } }], '已装到 {count} 个配置')
  }
  /** 设置配置：新勾上的装最新版本，取消勾选的卸下，已装着的不动。 */
  const assign = (group: ExtensionGroup, { add, remove }: ConfigPick) => applyEach([
    { ids: add, change: { kind: 'install', extensions: [extensionRef(group.latest)] } },
    { ids: remove, change: { kind: 'uninstall', chromeIds: [group.chromeId] } },
  ], '已更新 {count} 个配置')
  /** 把每组里的这些配置换成那一组的最新版本。 */
  const upgrade = (jobs: readonly { group: ExtensionGroup; fingerprintIds: string[] }[]) => applyEach(
    jobs.map(({ group, fingerprintIds }) => ({ ids: fingerprintIds, change: { kind: 'install', extensions: [extensionRef(group.latest)] } })),
    '已升级 {count} 个配置',
  )
  const outdatedOf = (group: ExtensionGroup) => group.configs.filter((row) => row.outdated).map((row) => row.fingerprintId)
  const uninstall = (group: ExtensionGroup, fingerprintIds: string[]) =>
    applyEach([{ ids: fingerprintIds, change: { kind: 'uninstall', chromeIds: [group.chromeId] } }], '已从 {count} 个配置卸下')
  const remove = (extensionIds: string[]) => run(async () => {
    try {
      await workspace.fingerprintExtensions.remove({ ids: extensionIds })
      toast.add({ type: 'success', title: t('已删除') })
      selection.clear()
    } catch (cause) {
      toast.add({ ...errorToast, title: t('删除失败'), description: t(cause instanceof Error ? cause.message : '服务器暂时不可用') })
    }
  })

  const usageOptions: FilterOption<UsageFilter>[] = [
    { value: 'used', label: '使用中', count: counts.used },
    { value: 'outdated', label: '待升级', count: counts.outdated, dot: 'bg-warning' },
    { value: 'unused', label: '未使用', count: counts.unused },
  ]
  const outdatedChosen = chosen.filter((group) => group.outdated)
  const hasFilter = Boolean(query.trim() || usage.length)
  return (
    <Page
      title="扩展中心"
      titleMeta={
        extensions.loaded ? (
          <>
            <StatusPill>{t('{count} 个扩展', { count: counts.all })}</StatusPill>
            {counts.outdated > 0 ? (
              <StatusPill tone="warning" dot="bg-warning">{t('{count} 个待升级', { count: counts.outdated })}</StatusPill>
            ) : null}
          </>
        ) : undefined
      }
      fill
      actions={<>
        <Button variant="ghost" size="icon-sm" aria-label={t('刷新')} title={t('刷新')} disabled={extensions.loading || busy}
          aria-busy={extensions.loading} onClick={() => void extensions.reload()}>
          <RefreshCwIcon className={extensions.loading ? 'animate-spin' : undefined} />
        </Button>
        <Button size="sm" disabled={!state.available || busy} aria-haspopup="dialog" aria-expanded={adding} onClick={() => setAdding(true)}>
          <PlusIcon />{t('添加扩展')}
        </Button>
      </>}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <ListQueryBar
          label="查询扩展"
          placeholder="搜索名称或扩展 ID"
          query={query}
          onQueryChange={setQuery}
          hasFilter={hasFilter}
          onReset={() => {
            setQuery('')
            setUsage([])
          }}
          filters={counts.all > 0 && (
            <FilterMenu label="使用情况" values={usage} options={usageOptions} onChange={setUsage} />
          )}
        />
        <ListFrame
          fill
          empty={!groups.length}
          toolbar={chosen.length > 0 && (
            <SelectionToolbar
              label={t('已选 {count}', { count: chosen.length })}
              onClear={selection.clear}
            >
              <ToolbarButton icon={<PlusIcon />} label={t('安装')} title={t('装到配置')} disabled={busy}
                onClick={() => setInstalling(chosen.map((group) => group.chromeId))} />
              <ToolbarButton icon={<ArrowUpCircleIcon />} label={t('升级')} count={outdatedChosen.length}
                disabled={busy || !outdatedChosen.length}
                onClick={() => void upgrade(outdatedChosen.map((group) => ({ group, fingerprintIds: outdatedOf(group) })))} />
              <ToolbarButton icon={<Trash2Icon />} label={t('删除')} destructive
                disabled={busy || chosen.some((group) => group.configs.length > 0)}
                onClick={() => setConfirm({
                  kind: 'delete',
                  extensionIds: chosen.flatMap((group) => group.versions.map((item) => item.id)),
                  title: t('删除 {count} 个扩展？', { count: chosen.length }),
                })} />
            </SelectionToolbar>
          )}
        >
          <ListTable className="table-fixed min-w-[328px]" aria-label={t('扩展中心')}>
            <ListHeader sticky>
              <ListHead className="w-10 pl-3">
                <HeadCheckbox label={t('全选')} all={selection.all} some={selection.some} disabled={!groups.length}
                  onChange={(checked) => selection.select(groups.map((group) => group.chromeId), checked)} />
              </ListHead>
              <ListHead className="min-w-60">{t('名称')}</ListHead>
              <ListHead className={`w-36 ${columns.version}`}>{t('版本')}</ListHead>
              <ListHead className={`w-44 ${columns.used}`}>{t('使用中')}</ListHead>
              <ListHead className={`w-24 ${columns.size}`}>{t('大小')}</ListHead>
              <ListHead className={`w-40 ${columns.created}`}>{t(local ? '添加时间' : '上传时间')}</ListHead>
              <ListHead className="w-12 pr-3" aria-label={t('详情')} />
            </ListHeader>
            <ListBody>
              {groups.map((group) => {
                const { latest } = group
                return (
                  <ListRow key={group.chromeId} selected={selection.has(group.chromeId)} onToggle={() => selection.toggle(group.chromeId)}>
                    <ListCell className="py-2.5 pl-3">
                      <RowCheckbox label={t('选择 {name}', { name: latest.name })} checked={selection.has(group.chromeId)}
                        onChange={(checked) => selection.select([group.chromeId], checked)} />
                    </ListCell>
                    <ListCell className="py-2.5">
                      <span className="flex min-w-0 items-center gap-3">
                        <ExtensionIcon icon={latest.icon} />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="truncate font-medium">{latest.name}</span>
                          {latest.description
                            ? <span className="text-muted-foreground truncate text-xs" title={latest.description}>{latest.description}</span>
                            : <span className="text-muted-foreground/80 truncate font-mono text-[length:var(--ui-caption-size)]">{group.chromeId}</span>}
                        </span>
                      </span>
                    </ListCell>
                    <ListCell className={`py-2.5 ${columns.version}`}>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="secondary" className="font-mono text-xs font-normal">{latest.version}</Badge>
                        {group.versions.length > 1
                          ? <span className="text-muted-foreground text-xs">{t('{count} 个版本', { count: group.versions.length })}</span>
                          : null}
                      </span>
                    </ListCell>
                    <ListCell className={`py-2.5 ${columns.used}`}>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="tabular-nums">{group.configs.length ? t('{count} 个配置', { count: group.configs.length }) : '-'}</span>
                        {group.outdated
                          ? <Badge variant="outline" className="border-warning/35 bg-warning/10 text-warning">{t('{count} 个待升级', { count: group.outdated })}</Badge>
                          : null}
                      </span>
                    </ListCell>
                    <ListCell className={`py-2.5 tabular-nums ${columns.size}`}>{formatBytes(latest.size)}</ListCell>
                    <ListCell className={`text-muted-foreground py-2.5 tabular-nums ${columns.created}`}>{formatDateTime(latest.createdAt, locale)}</ListCell>
                    <ListCell className="py-2.5 pr-3 text-right">
                      <InfoButton label={t('{name} 的详情', { name: latest.name })} onClick={() => openDetail(group)} />
                    </ListCell>
                  </ListRow>
                )
              })}
              {!groups.length && (
                <ListEmpty colSpan={7}>
                  {!extensions.loaded ? <Spinner className="mx-auto" /> : t(hasFilter ? '没有匹配的扩展' : local ? '尚未添加扩展' : '还没有上传过扩展')}
                </ListEmpty>
              )}
            </ListBody>
          </ListTable>
        </ListFrame>
      </div>

      {detail && (
        <ExtensionDetailSheet
          key={detail.chromeId}
          group={detail}
          gone={detailGone}
          busy={busy}
          browsers={browsers}
          onAssign={(pick) => assign(detail, pick)}
          onEditConfig={(id) => navigate(configHref(id))}
          onUpgrade={(ids) => void upgrade([{ group: detail, fingerprintIds: ids }])}
          onUninstall={(ids) => {
            if (ids.length === 1) void uninstall(detail, ids)
            else setConfirm({ kind: 'uninstall', group: detail, fingerprintIds: ids })
          }}
          onDelete={(ids) => setConfirm({
            kind: 'delete',
            extensionIds: ids,
            title: ids.length === detail.versions.length
              ? t('删除 {name}？', { name: detail.latest.name })
              : ids.length === 1
                ? t('删除版本 {version}？', { version: detail.versions.find((item) => item.id === ids[0])?.version ?? '' })
                : t('删除 {count} 个版本？', { count: ids.length }),
          })}
          onClose={closeDetail}
        />
      )}
      {installing && (
        <ConfigPickerDialog
          mode="add"
          title={t('把 {count} 个扩展装到配置', { count: installing.length })}
          members={new Map()}
          running={browsers.running}
          busy={busy}
          onPick={({ add }) => install(installing, add)}
          onClose={() => setInstalling(null)}
        />
      )}
      {adding ? (
        <ExtensionAddDialog
          current={groups.flatMap((group) => group.versions)}
          onAdded={(added) => {
            toast.add({ type: 'success', title: t(local ? '已在本机保存 {count} 个扩展' : '已上传 {count} 个扩展', { count: added.length }) })
            void extensions.reload()
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
      <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent initialFocus={confirmCancel}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === 'uninstall'
                ? t('从 {count} 个配置卸下 {name}？', { count: confirm.fingerprintIds.length, name: confirm.group.latest.name })
                : confirm?.title}
            </AlertDialogTitle>
            {confirm?.kind === 'delete' ? <AlertDialogDescription>{t('删除后无法恢复，需要时重新添加。')}</AlertDialogDescription> : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel ref={confirmCancel}>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => {
              const current = confirm
              setConfirm(null)
              if (current?.kind === 'uninstall') void uninstall(current.group, current.fingerprintIds)
              else if (current) void remove(current.extensionIds)
            }}>
              {t(confirm?.kind === 'uninstall' ? '卸下' : '删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  )
}
