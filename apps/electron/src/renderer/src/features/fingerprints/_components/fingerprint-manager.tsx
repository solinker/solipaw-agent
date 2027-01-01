import { useAccount } from '@/providers/account-provider'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloudSyncIcon,
  CookieIcon,
  CircleDotIcon,
  CopyIcon,
  DatabaseIcon,
  DownloadIcon,
  EyeIcon,
  ImportIcon,
  MonitorDot,
  NetworkIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SquareIcon,
  TagsIcon,
  Trash2Icon,
  WifiIcon,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  FINGERPRINT_PAGE_SIZES,
  fingerprintFormFactorOf,
  fingerprintSyncOf,
  fingerprintOses,
  profileExitKey,
  isFirefoxKernel,
  profileKernelOf,
  type FingerprintCatalog,
  type FingerprintOs,
  type FingerprintPageSize,
  type FingerprintProfile,
  type FingerprintProxyExitRecord,
  type ProxyPoolRefView,
  kernelVersionLabel,
  osName,
  proxyFields,
  createFingerprintDraft,
} from '@solipaw/contracts'
import { Badge } from '@solipaw/ui/components/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@solipaw/ui/components/tooltip'
import { Button } from '@solipaw/ui/components/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@solipaw/ui/components/select'
import { Spinner } from '@solipaw/ui/components/spinner'
import { toast } from '@solipaw/ui/components/toast'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from '@solipaw/ui/components/alert-dialog'
import { DropdownMenuItem } from '@solipaw/ui/components/dropdown-menu'
import {
  HeadCheckbox,
  InfoButton,
  ListBody,
  ListCell,
  ListEmpty,
  ListFrame,
  ListHead,
  ListHeader,
  ListRow,
  ListTable,
  RowCheckbox,
  RowIconButton,
  RunToggle,
  SelectionToolbar,
  ToolbarButton,
  useListSelection,
} from '@/components/list-table'
import { type FingerprintLabelKind } from '@solipaw/api'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'
import { useWorkspace } from '@/providers/desktop-provider'
import { Page } from '@/components/page-layout'
import { StatusPill } from '../../_components/workbench-ui'
import { FilterMenu, ListQueryBar, type FilterOption } from '../../_components/list-query'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'

import { ErrorToast, errorToast, useErrorToast } from '@/hooks/use-error-toast'
import { useFingerprintBrowsers } from '../_hooks/use-fingerprint-browsers'
import { useFingerprintCatalog } from '../_hooks/use-fingerprint-catalog'
import { useFingerprintLabels } from '../_hooks/use-fingerprint-labels'
import { useFingerprintLeases } from '../_hooks/use-fingerprint-leases'
import { useFingerprintPage } from '../_hooks/use-fingerprint-page'
import { kernelProgressLabel, useKernelOptions } from '../_hooks/use-kernel-options'
import { FingerprintEditor } from './fingerprint-editor'
import { FingerprintBulkLabelDialog } from './fingerprint-bulk-label-dialog'
import { FingerprintControlPanel } from './fingerprint-control-panel'
import { ProfileImportDialog } from './profile-import-dialog'
import { TABLE_MIN_CLASS, columns } from './fingerprint-columns'
import { LabelManagerDialog, RemarkCell, StatusCell, TagsCell, nextLabelColor } from './fingerprint-labels'
import { eachLimit, type BatchFailure } from '../_lib/fingerprint-batch'
import { KernelIcon } from './kernel-icon'
import { fingerprintCategories, type FingerprintCategory } from '../_lib/fingerprint-categories'
import { formatDateTime } from '../_lib/fingerprint-format'
import { FingerprintCacheDialog } from './fingerprint-cache-dialog'
import { FingerprintProxyDialog } from './fingerprint-proxy-dialog'
import { FingerprintSyncDialog } from './fingerprint-sync-dialog'
import { OsIcon } from './editor/os-icon'

const proxyLabels: Record<string, string> = { http: 'HTTP', https: 'HTTPS', socks4: 'SOCKS4', socks5: 'SOCKS5' }
type OsFilter = 'desktop' | 'mobile' | FingerprintOs

/** 系统筛选的一项是否符合：`desktop`、`mobile` 是设备形态，其余是具体系统。 */
const osMatches = (value: OsFilter, os: FingerprintOs) =>
  value === 'desktop' || value === 'mobile' ? fingerprintFormFactorOf(os) === value : value === os

/** 代理列：第一行是类型与地址（悬停可快捷修改代理），第二行是带状态点的出口 IP 与时区及检测按钮。 */
function ProxyCell({
  profile,
  pooled,
  exit,
  checking,
  disabled,
  onCheck,
  onEditProxy,
}: {
  profile: FingerprintProfile
  pooled: ProxyPoolRefView | undefined
  exit: FingerprintProxyExitRecord | undefined
  checking: boolean
  disabled: boolean
  onCheck: () => void
  onEditProxy: () => void
}) {
  const { t, locale } = useLocale()
  const server = pooled?.kind === 'proxy' ? pooled.server : profile.config.proxy?.server
  const { scheme, host, port } = proxyFields(server)
  const quickEdit = (
    <RowIconButton
      label={t('修改 {name} 的代理', { name: profile.name })}
      tip={t('修改代理')}
      size="icon-xs"
      className="-my-1 opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100"
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onEditProxy()
      }}
    >
      <PencilIcon className="size-3" />
    </RowIconButton>
  )
  if (pooled?.kind === 'group')
    return (
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <Badge variant="outline" className="text-[0.6875rem]">{t('代理配置分组')}</Badge>
          <span className="min-w-0 truncate text-xs">{pooled.group}</span>
          {quickEdit}
        </span>
        <span className="text-muted-foreground text-xs">{t('{count} 个代理，启动时挑选', { count: pooled.size })}</span>
      </div>
    )
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="flex min-w-0 items-center gap-1.5">
        {pooled?.kind === 'proxy' ? (
          <span className="flex min-w-0 items-center gap-1.5" title={pooled.server}>
            <Badge variant="outline" className="text-[0.6875rem]">{t('代理配置')}</Badge>
            <span className="min-w-0 truncate text-xs">{pooled.name}</span>
          </span>
        ) : profile.proxyPool ? (
          <span className="text-destructive text-xs">{t('代理已不在代理配置里')}</span>
        ) : server ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <Badge variant="outline" className="font-mono text-[0.6875rem]">
              {proxyLabels[scheme] ?? scheme.toUpperCase()}
            </Badge>
            <span className="min-w-0 truncate font-mono text-xs">{port ? `${host}:${port}` : host}</span>
          </span>
        ) : (
          <span className="text-muted-foreground text-xs">{t('直连')}</span>
        )}
        {quickEdit}
      </span>
      <span className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
        <span
          aria-hidden="true"
          className={cn('size-1.5 shrink-0 rounded-full', exit ? 'bg-success' : 'bg-muted-foreground/35')}
        />
        <span
          className="min-w-0 truncate tabular-nums"
          title={
            exit
              ? t('{country} · 检测于 {time}', {
                  country: exit.country,
                  time: new Date(exit.checkedAt).toLocaleString(locale),
                })
              : undefined
          }
        >
          {exit ? `${exit.ip} · ${exit.timezone}` : t('出口未检测')}
        </span>
        <RowIconButton
          label={t('检测 {name} 的出口', { name: profile.name })}
          size="icon-xs"
          className="-my-1"
          disabled={disabled || checking}
          aria-busy={checking}
          onClick={onCheck}
        >
          {checking ? <Spinner className="size-3" /> : <RefreshCwIcon />}
        </RowIconButton>
      </span>
    </div>
  )
}

function removingNames(profiles: readonly FingerprintProfile[], t: ReturnType<typeof useLocale>['t']) {
  const names = profiles.slice(0, 5).map((profile) => profile.name).join('、')
  return profiles.length > 5 ? t('{names} 等 {count} 个', { names, count: profiles.length }) : names
}

function profileOsOf(profile: FingerprintProfile): FingerprintOs | undefined {
  const os = (profile.config as { os?: FingerprintOs }).os
  return os && fingerprintOses.includes(os) ? os : undefined
}

export function FingerprintManager({ state, mirrorEnabled }: { state: BrowserSettingsState; mirrorEnabled: boolean }) {
  const workspace = useWorkspace()
  const cloud = useAccount().location === 'cloud'
  const { t, locale } = useLocale()
  const list = useFingerprintPage(state)
  const { reload, query, setQuery } = list
  const [statusFilter, setStatusFilter] = useState<string[]>([])
  const [osFilter, setOsFilter] = useState<OsFilter[]>([])
  const [tagFilter, setTagFilter] = useState<string[]>([])
  const [isNew, setIsNew] = useState(false)
  const [importing, setImporting] = useState(false)
  const importButton = useRef<HTMLButtonElement | null>(null)
  const returnFocus = useRef<HTMLButtonElement | null>(null)
  const newButton = useRef<HTMLButtonElement | null>(null)
  const deleteCancel = useRef<HTMLButtonElement | null>(null)
  const deleteTrigger = useRef<HTMLButtonElement | null>(null)
  const menuTrigger = useRef<HTMLButtonElement | null>(null)
  const kernel = useFingerprintCatalog(state)
  const browsers = useFingerprintBrowsers()
  const kernels = useKernelOptions(state, { eager: true })
  const [editing, setEditing] = useState<{ profile: FingerprintProfile; catalog: FingerprintCatalog | null; section?: FingerprintCategory } | null>(null)
  /** 正在打开编辑器的按钮（`new` 或配置 ID）：读内核能力期间转圈。 */
  const [opening, setOpening] = useState<string | null>(null)
  const [removing, setRemoving] = useState<FingerprintProfile[] | null>(null)
  const [cacheOf, setCacheOf] = useState<FingerprintProfile | null>(null)
  const [syncOf, setSyncOf] = useState<FingerprintProfile[] | null>(null)
  const [proxyOf, setProxyOf] = useState<FingerprintProfile[] | null>(null)
  const [checking, setChecking] = useState<ReadonlySet<string>>(() => new Set())
  const [controlOpen, setControlOpen] = useState(false)
  const [initialWindow, setInitialWindow] = useState<string>()
  const controlButton = useRef<HTMLButtonElement>(null)
  const controlOpener = useRef<HTMLButtonElement>(null)
  const openControl = (opener: HTMLButtonElement, id?: string) => {
    if (!mirrorEnabled) return
    controlOpener.current = opener
    setInitialWindow(id)
    setControlOpen(true)
  }
  const closeControl = () => setControlOpen(false)
  const controlReturnFocus = useCallback(() => {
    const opener = controlOpener.current
    return opener?.isConnected && !opener.disabled ? opener : controlButton.current
  }, [])
  const exitOf = (profile: FingerprintProfile) => {
    const key = profileExitKey(profile)
    return key ? state.exits[key] : undefined
  }
  const records = list.items
  const ids = useMemo(() => records.map((record) => record.profile.id), [records])
  // 运行窗口可以来自其他分页；沿用管理列表的配置标签分组。
  const mirrorIds = controlOpen ? browsers.mirrorWindows.map(({ id }) => id).filter(id => !ids.includes(id)).sort().join(',') : ''
  const labelIds = useMemo(() => mirrorIds ? [...ids, ...mirrorIds.split(',')] : ids, [ids, mirrorIds])
  const labels = useFingerprintLabels(labelIds, state.available)
  const [managing, setManaging] = useState<FingerprintLabelKind | null>(null)
  const [bulkLabel, setBulkLabel] = useState<{ kind: FingerprintLabelKind; ids: string[] } | null>(null)
  const [remarks, setRemarks] = useState<Record<string, { value: string; base: string; revision: number }>>({})
  const remarkOf = (profile: FingerprintProfile) => {
    const edited = remarks[profile.id]
    return edited && edited.revision === profile.revision && edited.base === (profile.remark ?? '')
      ? edited.value : (profile.remark ?? '')
  }
  const saveRemark = async (profile: FingerprintProfile, value: string) => {
    if (!(await labels.annotate([profile.id], { remark: value }))) return false
    setRemarks((known) => ({ ...known, [profile.id]: { value, base: profile.remark ?? '', revision: profile.revision } }))
    list.reload()
    return true
  }
  const ready = state.available && Boolean(state.data)

  const runningCount = useMemo(
    () => records.filter((record) => browsers.running.has(record.profile.id)).length,
    [records, browsers.running]
  )
  const statusOptions = useMemo<FilterOption<string>[]>(() => [
    { value: 'running', label: '运行中', count: runningCount, dot: 'bg-success' },
    ...labels.statuses.map((status) => ({
      value: status.id,
      label: status.name,
      translate: false,
      dot: status.color,
      count: records.filter((record) => labels.annotations[record.profile.id]?.statusId === status.id).length,
    })),
  ], [records, runningCount, labels.statuses, labels.annotations])
  const tagOptions = useMemo<FilterOption<string>[]>(() => labels.tags.map((tag) => ({
    value: tag.id,
    label: tag.name,
    translate: false,
    dot: tag.color,
    count: records.filter((record) => (labels.annotations[record.profile.id]?.tagIds ?? []).includes(tag.id)).length,
  })), [records, labels.tags, labels.annotations])
  // 选过的状态或标签被删掉后不再参与筛选
  const statusValues = useMemo(
    () => statusFilter.filter((value) => statusOptions.some((option) => option.value === value)),
    [statusFilter, statusOptions]
  )
  const tagValues = useMemo(() => tagFilter.filter((id) => labels.tags.some((tag) => tag.id === id)), [tagFilter, labels.tags])

  // 页面内快速筛选：状态（含运行中）、系统与标签；同一项里选几个是“或”，三项之间是“且”
  const visibleRecords = useMemo(() => records.filter(({ profile }) => {
    if (statusValues.length) {
      const statusId = labels.annotations[profile.id]?.statusId
      if (!statusValues.some((value) => (value === 'running' ? browsers.running.has(profile.id) : value === statusId))) return false
    }
    if (osFilter.length) {
      const os = profileOsOf(profile)
      if (!os || !osFilter.some((value) => osMatches(value, os))) return false
    }
    if (tagValues.length) {
      const tagIds = labels.annotations[profile.id]?.tagIds ?? []
      if (!tagValues.some((id) => tagIds.includes(id))) return false
    }
    return true
  }), [records, statusValues, osFilter, tagValues, browsers.running, labels.annotations])

  const hasLocalFilter = statusValues.length > 0 || osFilter.length > 0 || tagValues.length > 0

  const selection = useListSelection(
    visibleRecords.map((record) => record.profile.id),
    `${list.page}|${list.pageSize}|${list.search}|${statusValues.join()}|${osFilter.join()}|${tagValues.join()}`
  )
  const chosen = visibleRecords.filter((record) => selection.has(record.profile.id)).map((record) => record.profile)
  const hasFirefox = chosen.some((item) => isFirefoxKernel(item.kernel))
  const openProfile = (profile: FingerprintProfile) => void browsers.open(profile.id)
  const openProfiles = (profiles: readonly FingerprintProfile[]) => void browsers.openMany(profiles)
  const startable = chosen.filter((item) => !browsers.running.has(item.id) && !browsers.pending.has(item.id))
  const stoppable = chosen.filter((item) => browsers.running.has(item.id) && !browsers.pending.has(item.id))
  /** 勾选里有已启动的浏览器时工具栏只给“停止”，否则只给“启动”。 */
  const anyRunning = chosen.some((item) => browsers.running.has(item.id))

  /**
   * 打开编辑器：已有配置用它自己的内核，新配置先选中一个（优先已经装好的，见 `useKernelOptions.forEditor`）。
   * 读取已安装的内核或离线设备模板。打开编辑器本身不会自动下载内核。
   */
  const openEditor = async (
    trigger: HTMLButtonElement | null,
    key: string,
    profile: (catalog: FingerprintCatalog | null, kernel: string) => FingerprintProfile,
    existing?: FingerprintProfile,
    section?: FingerprintCategory
  ) => {
    if (opening) return
    returnFocus.current = trigger
    state.clearError()
    setOpening(key)
    const [target, defaults] = await Promise.all([
      kernels.forEditor(existing ? profileKernelOf(existing.kernel) : undefined),
      key === 'new' ? workspace.fingerprints.syncDefaults().catch(() => null) : undefined,
    ])
    if (defaults === null && !isFirefoxKernel(target?.milestone)) {
      setOpening(null)
      toast.add({ ...errorToast, title: t('无法读取同步默认值，请联网后重试') })
      return
    }
    const catalog = target && (target.installed || target.draft) ? await kernel.ensure(target.milestone) : null
    setOpening(null)
    if (!target) {
      toast.add({ ...errorToast, title: t('暂时没有可用的内置浏览器内核，请联网后重试') })
      return
    }
    // 本机构建缺少设备目录时仍允许进入编辑器更换程序或恢复。
    if (target.installed && !catalog && !target.local) return
    setIsNew(key === 'new')
    const draft = profile(catalog, target.milestone)
    setEditing({
      profile: defaults && !isFirefoxKernel(target.milestone) ? { ...draft, sync: defaults } : draft,
      catalog, ...(section && { section }),
    })
  }

  /**
   * 从别的页面链过来（扩展中心“打开配置”）：`?edit=<配置 ID>&section=<分类>` 打开这个配置的编辑器并滚到那个分类，
   * 打开后去掉参数。
   */
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const linkedId = search.get('edit')
  const linkedImport = search.get('import') === '1'
  const linkedSection = search.get('section')
  const openLinked = useEffectEvent(async (id: string, section: string | null) => {
    try {
      const { profile } = await state.loadFingerprint(id)
      const category = fingerprintCategories.find((item) => item === section)
      await openEditor(newButton.current, id, () => profile, profile, category)
    } catch (cause) {
      toast.add({ ...errorToast, title: t('没有打开配置'), description: t(cause instanceof Error ? cause.message : '配置不存在或已被删除') })
    }
  })
  useEffect(() => {
    if ((!linkedId && !linkedImport) || !ready) return
    navigate('/fingerprints', { replace: true })
    if (linkedId) void openLinked(linkedId, linkedSection)
    else setImporting(true)
  }, [linkedId, linkedImport, linkedSection, ready, navigate])

  const checkExits = async (profiles: readonly FingerprintProfile[]) => {
    const targets = profiles.filter((profile) => !checking.has(profile.id) && profile.proxyPool?.kind !== 'group')
    const groups = new Map<string, FingerprintProfile[]>()
    for (const profile of targets) {
      const key = profileExitKey(profile)!
      groups.set(key, [...(groups.get(key) ?? []), profile])
    }
    const mark = (ids: readonly string[], on: boolean) =>
      setChecking((current) => {
        const next = new Set(current)
        for (const id of ids) {
          if (on) next.add(id)
          else next.delete(id)
        }
        return next
      })
    mark(targets.map((profile) => profile.id), true)
    const failures: BatchFailure[] = []
    await eachLimit([...groups.values()], 4, async (group) => {
      const [first] = group
      try {
        await state.checkExit(first!.config.proxy, { fingerprintId: first!.id, pool: first!.proxyPool })
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : '检测出口失败'
        failures.push(...group.map((profile) => ({ name: profile.name, message })))
      } finally {
        mark(group.map((profile) => profile.id), false)
      }
    })
    const [failed] = failures
    if (failed)
      toast.add({
        ...errorToast,
        title:
          profiles.length === 1
            ? t('{name} 的出口检测失败', { name: failed.name })
            : t('{count} 个配置的出口检测失败', { count: failures.length }),
        description: profiles.length === 1 ? t(failed.message) : `${failed.name}：${t(failed.message)}`,
      })
  }

  const remove = async (profiles: readonly FingerprintProfile[]) => {
    const results = await state.commandAll(profiles.map((profile) => ({ action: 'deleteFingerprint' as const, id: profile.id })))
    if (!results) return
    const failures = results.flatMap((result, index) =>
      result.ok ? [] : [{ name: profiles[index]!.name, message: result.error }])
    const removed = profiles.length - failures.length
    if (removed) {
      setRemoving(null)
      selection.select(profiles.map((profile) => profile.id), false)
      reload()
      toast.add({ type: 'success', title: profiles.length === 1 ? t('配置已删除。') : t('已删除 {count} 个配置。', { count: removed }) })
    }
    const [failed] = failures
    if (failed)
      toast.add({
        ...errorToast,
        title: profiles.length === 1 ? t('配置删除失败') : t('{count} 个配置删除失败', { count: failures.length }),
        description: profiles.length === 1 ? t(failed.message) : `${failed.name}：${t(failed.message)}`,
      })
  }

  const copy = async (profiles: readonly FingerprintProfile[]) => {
    let done = 0
    let last = ''
    for (const profile of profiles) {
      const name = t('{name} 副本', { name: profile.name }).slice(0, 100)
      if (!(await state.command({ action: 'copyFingerprint', id: profile.id, name }))) break
      done += 1
      last = name
    }
    if (!done) return
    list.reload('last')
    toast.add({
      type: 'success',
      title: profiles.length === 1 ? t('已复制为“{name}”。', { name: last }) : t('已复制 {count} 个配置。', { count: done }),
    })
  }

  const { runningKey } = browsers
  const previousRunning = useRef(runningKey)
  useEffect(() => {
    const previous = previousRunning.current
    previousRunning.current = runningKey
    if (previous === runningKey) return
    reload()
  }, [runningKey, reload])
  const leases = useFingerprintLeases(ids, state.available, runningKey)
  useErrorToast(editing || importing ? '' : state.status === 'signed-out' ? '请先登录以管理配置。' : state.error)

  const displayedRows = visibleRecords.map(record => ({ record, exit: exitOf(record.profile) }))

  useEffect(() => {
    if (!mirrorEnabled) {
      setControlOpen(false)
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (controlOpen || event.defaultPrevented || event.isComposing || event.repeat || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'j') return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      event.preventDefault()
      if (controlButton.current) openControl(controlButton.current)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [controlOpen, mirrorEnabled])

  const osOptions: FilterOption<OsFilter>[] = [
    { value: 'desktop', label: '桌面端' },
    { value: 'mobile', label: '手机端' },
    { value: 'macos', label: 'macOS' },
    { value: 'windows', label: 'Windows' },
    { value: 'linux', label: 'Linux' },
    { value: 'android', label: 'Android' },
    { value: 'ios', label: 'iOS' },
  ]

  return (
    <Page
      title="配置管理"
      titleMeta={
        list.loaded ? (
          <>
            <StatusPill>{t('{count} 个配置', { count: list.total })}</StatusPill>
            {runningCount > 0 ? (
              <StatusPill tone="success" dot="bg-success" pulse>
                {t('{count} 运行中', { count: runningCount })}
              </StatusPill>
            ) : null}
          </>
        ) : undefined
      }
      fill
      actions={<>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('刷新')}
          title={t('刷新')}
          disabled={!state.available || state.busy}
          aria-busy={state.busy}
          onClick={() => {
            void state.command({ action: 'list' })
            reload()
            browsers.conflicts.refresh()
            kernel.reset()
            void kernels.refresh()
          }}
        >
          <RefreshCwIcon className={state.busy ? 'animate-spin' : undefined} />
        </Button>
        <Button
          ref={importButton}
          variant="outline"
          size="sm"
          disabled={!ready || state.busy || Boolean(opening)}
          onClick={() => setImporting(true)}
        >
          <ImportIcon />
          {t('导入配置')}
        </Button>
        {mirrorEnabled && (
          <Button
            ref={controlButton}
            type="button"
            size="sm"
            variant="outline"
            data-testid="fingerprint-control-open"
            aria-haspopup="dialog"
            aria-expanded={controlOpen}
            aria-keyshortcuts="Meta+J Control+J"
            title={t('配置中控（⌘J / Ctrl+J）')}
            onClick={(event) => openControl(event.currentTarget)}
          >
            <MonitorDot aria-hidden="true" />
            {t('配置中控')}
          </Button>
        )}
        <Button
          ref={newButton}
          size="sm"
          disabled={!ready || state.busy || Boolean(opening)}
          aria-busy={opening === 'new'}
          onClick={(event) =>
            void openEditor(event.currentTarget, 'new', (catalog, picked) =>
              createFingerprintDraft((seed) => t('配置 {seed}', { seed }), catalog ?? undefined, picked)
            )
          }
        >
          {opening === 'new' ? <Spinner /> : <PlusIcon />}
          {t('新建配置')}
        </Button>
      </>}
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <ListQueryBar
          label="查询配置"
          placeholder="搜索名称、备注、代理或出口 IP"
          query={query}
          onQueryChange={setQuery}
          hasFilter={hasLocalFilter || Boolean(query.trim())}
          onReset={() => {
            setQuery('')
            setStatusFilter([])
            setOsFilter([])
            setTagFilter([])
          }}
          filters={<>
            {(runningCount > 0 || labels.statuses.length > 0) && (
              <FilterMenu label="状态" values={statusValues} options={statusOptions} onChange={setStatusFilter} />
            )}
            <FilterMenu label="系统" values={osFilter} options={osOptions} onChange={setOsFilter} />
            {labels.tags.length > 0 && (
              <FilterMenu label="标签" values={tagValues} options={tagOptions} onChange={setTagFilter} />
            )}
          </>}
        />
        <ListFrame
          fill
          empty={!visibleRecords.length}
          toolbar={chosen.length > 0 && (
            <SelectionToolbar
              label={t('已选 {count}', { count: chosen.length })}
              onClear={selection.clear}
              moreRef={menuTrigger}
              moreDisabled={!ready || state.busy}
              more={
                <>
                  <DropdownMenuItem onClick={() => void copy(chosen)}>
                    <CopyIcon />{t('复制')}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={chosen.length !== 1} onClick={() => setCacheOf(chosen[0] ?? null)}>
                    <DatabaseIcon />{t('缓存数据')}
                  </DropdownMenuItem>
                  <DropdownMenuItem data-testid="fingerprint-bulk-tags-open"
                    onClick={() => setBulkLabel({ kind: 'tag', ids: chosen.map(profile => profile.id) })}>
                    <TagsIcon aria-hidden />{t('标签')}
                  </DropdownMenuItem>
                  <DropdownMenuItem data-testid="fingerprint-bulk-status-open"
                    onClick={() => setBulkLabel({ kind: 'status', ids: chosen.map(profile => profile.id) })}>
                    <CircleDotIcon aria-hidden />{t('状态')}
                  </DropdownMenuItem>
                </>
              }
            >
              {anyRunning ? (
                <ToolbarButton icon={<SquareIcon />} label={t('停止')} count={stoppable.length}
                  disabled={!ready || !browsers.available || !stoppable.length} onClick={() => void browsers.closeMany(stoppable)} />
              ) : (
                <ToolbarButton icon={<PlayIcon />} label={t('启动')} count={startable.length}
                  disabled={!ready || !browsers.available || !startable.length} onClick={() => openProfiles(startable)} />
              )}
              <ToolbarButton icon={<WifiIcon />} label={t('检测')} title={t('检测出口')}
                disabled={!ready || chosen.every((item) => checking.has(item.id))} onClick={() => void checkExits(chosen)} />
              <ToolbarButton icon={<NetworkIcon />} label={t('代理')} title={t('修改代理')}
                disabled={!ready || state.busy} onClick={() => setProxyOf(chosen)} />
              {cloud && <ToolbarButton icon={<CloudSyncIcon />} label={t('同步')} title={t(hasFirefox ? 'Firefox 仅支持本地会话' : '批量修改同步项')}
                disabled={hasFirefox || !ready || state.busy || list.loading || !browsers.available} onClick={() => setSyncOf(chosen)} />}
              <ToolbarButton icon={<Trash2Icon />} label={t('删除')} destructive
                disabled={!ready || state.busy || chosen.some((item) => browsers.pending.has(item.id))}
                onClick={(event) => {
                  deleteTrigger.current = event.currentTarget
                  state.clearError()
                  setRemoving(chosen)
                }} />
            </SelectionToolbar>
          )}
        >
          <ListTable className={cn('table-fixed', TABLE_MIN_CLASS)} aria-label={t('配置管理')}>
            <ListHeader sticky>
              <ListHead className="w-10 pl-3">
                <HeadCheckbox label={t('全选本页')} all={selection.all} some={selection.some} disabled={!visibleRecords.length}
                  onChange={(checked) => selection.select(visibleRecords.map((record) => record.profile.id), checked)} />
              </ListHead>
              <ListHead className="w-10 px-1" aria-label={t('启动或停止')} />
              <ListHead className={`w-14 pl-2 ${columns.serial}`}>{t('序号')}</ListHead>
              <ListHead>{t('名称')}</ListHead>
              <ListHead className={`w-[96px] ${columns.status}`}>{t('状态')}</ListHead>
              <ListHead className={`w-[128px] ${columns.tags}`}>{t('标签')}</ListHead>
              <ListHead className={`w-[112px] ${columns.remark}`}>{t('备注')}</ListHead>
              <ListHead className={`w-[216px] ${columns.proxy}`}>{t('代理')}</ListHead>
              <ListHead className={`w-40 ${columns.created}`}>{t('创建时间')}</ListHead>
              <ListHead className={`w-40 ${columns.opened}`}>{t('最近打开')}</ListHead>
              <ListHead className="w-20 pr-3" aria-label={t('配置操作')} />
            </ListHeader>
            <ListBody>
              {displayedRows.map(({ record: { profile: item, serial, createdAt, openedAt, proxyPool: pooled }, exit }) => {
                const running = browsers.running.has(item.id)
                const conflict = browsers.conflicts.data?.find((entry) => entry.id === item.id)
                const elsewhere = running || browsers.pending.has(item.id) ? undefined : leases.get(item.id)
                const marks = labels.annotations[item.id]
                const status = marks?.statusId ? labels.byId.get(marks.statusId) : undefined
                const tags = (marks?.tagIds ?? []).flatMap((id) => labels.byId.get(id) ?? [])
                const switching = browsers.pending.has(item.id)
                const os = profileOsOf(item)
                const milestone = profileKernelOf(item.kernel)
                const version = kernels.info?.kernels.find((option) => option.milestone === milestone)
                const needsApp = version?.local || !version?.available
                const phase = browsers.phases.get(item.id)
                const retry = phase === 'retry' && !switching && !conflict && fingerprintSyncOf(item).length > 0
                const progress = !switching || running ? ''
                  : browsers.queued.has(item.id) ? t('排队中')
                  : phase === 'uploading' || phase === 'syncing' ? t('正在同步…')
                  : phase === 'closing' ? t('正在关闭…')
                  : kernelProgressLabel(kernels.states[milestone], t) || t('正在启动…')
                return (
                  <ListRow key={item.id} selected={selection.has(item.id)} onToggle={() => selection.toggle(item.id)}>
                    <ListCell className="py-2.5 pl-3">
                      <RowCheckbox label={t('选择 {name}', { name: item.name })} checked={selection.has(item.id)}
                        onChange={(checked) => selection.select([item.id], checked)} />
                    </ListCell>
                    <ListCell className="px-1 py-2.5">
                      {retry ? (
                        <RowIconButton label={t('重新打开 {name} 并重试同步', { name: item.name })} disabled={!ready || !browsers.available}
                          onClick={() => openProfile(item)}>
                          <RefreshCwIcon />
                        </RowIconButton>
                      ) : (
                        <RunToggle running={running} pending={switching} disabled={!ready || !browsers.available}
                          label={t(running ? '停止 {name} 的浏览器' : '启动 {name} 的浏览器', { name: item.name })}
                          tip={progress || undefined}
                          onClick={() => (running ? void browsers.close(item.id) : openProfile(item))} />
                      )}
                    </ListCell>
                    <ListCell className={`text-muted-foreground py-2.5 pl-2 tabular-nums ${columns.serial}`}>{serial}</ListCell>
                    <ListCell className="py-2">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="min-w-0 truncate font-medium" title={item.name}>{item.name}</span>
                          {item.cookies && (
                            <Tooltip>
                              <TooltipTrigger render={
                                <span role="img" aria-label={t('Cookie {count}', { count: item.cookies.count })}
                                  className="text-muted-foreground inline-flex shrink-0" />
                              }>
                                <CookieIcon aria-hidden="true" className="size-3.5" />
                              </TooltipTrigger>
                              <TooltipContent>{t('Cookie {count}', { count: item.cookies.count })}</TooltipContent>
                            </Tooltip>
                          )}
                          {progress ? (
                            <Badge role="status" variant="secondary" className="shrink-0">{progress}</Badge>
                          ) : retry ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={!ready || state.busy || Boolean(opening)}
                              className="text-warning h-5 shrink-0 rounded-full px-2 text-xs font-medium"
                              onClick={(event) => {
                                event.stopPropagation()
                                void openEditor(event.currentTarget, item.id, () => item, item, 'sync')
                              }}
                            >
                              {t('同步未完成')}
                            </Button>
                          ) : running && (
                            <Badge variant="secondary" className="text-success shrink-0 gap-1.5">
                              <span aria-hidden="true" className="bg-success size-1.5 animate-pulse rounded-full" />
                              {t('运行中')}
                            </Badge>
                          )}
                          {running && !switching && browsers.restart.has(item.id) && (
                            <Badge variant="outline" className="text-warning shrink-0">{t('待重新打开')}</Badge>
                          )}
                          {conflict && (
                            <Badge
                              variant="outline"
                              className="text-warning shrink-0"
                              title={t('请在设置的存储空间中查看同步冲突')}
                              render={<Link to="/settings/storage?tab=sync" onClick={(event) => event.stopPropagation()} />}
                            >
                              {t(conflict.choice ? '待应用同步选择' : '同步冲突')}
                            </Badge>
                          )}
                          {elsewhere && (
                            <Tooltip>
                              <TooltipTrigger render={
                                <span role="img" aria-label={t('在 {device} 上打开', { device: elsewhere.deviceName })}
                                  className="text-warning inline-flex shrink-0" />
                              }>
                                <MonitorDot aria-hidden="true" className="size-4" />
                              </TooltipTrigger>
                              <TooltipContent>{t('在 {device} 上打开', { device: elsewhere.deviceName })}</TooltipContent>
                            </Tooltip>
                          )}
                        </span>
                        <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
                          {os ? (
                            <span className="inline-flex shrink-0 items-center gap-1">
                              <OsIcon os={os} className="size-3" />
                              <span>{osName[os]}</span>
                            </span>
                          ) : null}
                          {os ? <span aria-hidden="true" className="opacity-45">·</span> : null}
                          <KernelIcon firefox={isFirefoxKernel(milestone)} className="size-3.5" />
                          <span className="truncate font-mono text-[length:var(--ui-caption-size)]">
                            {kernelVersionLabel(milestone)}
                          </span>
                          {/* 读到版本列表后，本机还没下载的内核标出来：在编辑里下载，或者启动时由 core 下载。 */}
                          {kernels.info && !kernels.installed(milestone) && (
                            <span className="inline-flex shrink-0 items-center gap-0.5" title={t(needsApp ? '请在编辑配置中重新选择内核' : '未下载')}>
                              {!needsApp && <DownloadIcon aria-hidden="true" className="size-3" />}
                              {t(needsApp ? '不可用' : '未下载')}
                            </span>
                          )}
                        </span>
                      </div>
                    </ListCell>
                    <ListCell className={`py-2 ${columns.status}`}>
                      <StatusCell name={item.name} status={status} statuses={labels.statuses} disabled={!state.available}
                        onPick={(id) => void labels.annotate([item.id], { statusId: id })} onManage={() => setManaging('status')} />
                    </ListCell>
                    <ListCell className={`py-2 ${columns.tags}`}>
                      <TagsCell name={item.name} assigned={tags} tags={labels.tags} disabled={!state.available}
                        onChange={(tagIds) => void labels.annotate([item.id], { tagIds })}
                        onCreate={(name) => labels.saveLabel({ kind: 'tag', name, color: nextLabelColor(labels.tags.length) })}
                        onManage={() => setManaging('tag')} />
                    </ListCell>
                    <ListCell className={`py-2 ${columns.remark}`}>
                      <RemarkCell key={`${item.id}:${item.revision}`} name={item.name} value={remarkOf(item)}
                        disabled={!state.available} onSave={(value) => saveRemark(item, value)} />
                    </ListCell>
                    <ListCell className={`py-2.5 ${columns.proxy}`}>
                      <ProxyCell
                        profile={item}
                        pooled={pooled}
                        exit={exit}
                        checking={checking.has(item.id)}
                        disabled={!ready}
                        onCheck={() => void checkExits([item])}
                        onEditProxy={() => setProxyOf([item])}
                      />
                    </ListCell>
                    <ListCell className={`py-2.5 tabular-nums ${columns.created}`}>{formatDateTime(createdAt, locale)}</ListCell>
                    <ListCell className={`text-muted-foreground py-2.5 tabular-nums ${columns.opened}`}>
                      {openedAt ? formatDateTime(openedAt, locale) : '-'}
                    </ListCell>
                    <ListCell className="py-2.5 pr-3 text-right">
                      <div className="flex justify-end gap-0.5">
                        {mirrorEnabled && browsers.mirrorWindows.some(window => window.id === item.id) ? <RowIconButton label={t('查看实时画面：{name}', { name: item.name })}
                          data-testid={'fingerprint-control-inspect-' + item.id} aria-haspopup="dialog"
                          onClick={event => openControl(event.currentTarget, item.id)}>
                          <EyeIcon aria-hidden="true" />
                        </RowIconButton> : null}
                        <InfoButton label={t('编辑 {name}', { name: item.name })} busy={opening === item.id}
                          disabled={!ready || state.busy || Boolean(opening)}
                          onClick={(event) => void openEditor(event.currentTarget, item.id, () => item, item)} />
                      </div>
                    </ListCell>
                  </ListRow>
                )
              })}
              {!visibleRecords.length && (
                <ListEmpty colSpan={11}>
                  {state.status === 'connecting' || !list.loaded ? (
                    list.error ? (
                      <ErrorToast message={t(list.error)} />
                    ) : (
                      <Spinner className="mx-auto" />
                    )
                  ) : (
                    ready && !state.error && <p>{t(list.search || hasLocalFilter ? '没有匹配的配置' : '尚未创建配置')}</p>
                  )}
                </ListEmpty>
              )}
            </ListBody>
          </ListTable>
        </ListFrame>
        {list.total > FINGERPRINT_PAGE_SIZES[0] && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
            <Select
              value={String(list.pageSize)}
              items={FINGERPRINT_PAGE_SIZES.map((size) => ({ value: String(size), label: t('{count} 条 / 页', { count: size }) }))}
              onValueChange={(next) => {
                if (next !== null) list.setPageSize(Number(next) as FingerprintPageSize)
              }}
            >
              <SelectTrigger aria-label={t('每页条数')} className="h-8 w-auto min-w-0 gap-2">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FINGERPRINT_PAGE_SIZES.map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {t('{count} 条 / 页', { count: size })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <nav aria-label={t('配置分页')} className="flex items-center gap-2">
              <span className="text-muted-foreground mr-1 text-xs tabular-nums">
                {t('共 {total} 个，第 {page} / {pages} 页', { total: list.total, page: list.page, pages: list.pages })}
              </span>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={t('上一页')}
                disabled={list.loading || list.page <= 1}
                onClick={() => list.setPage(list.page - 1)}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={t('下一页')}
                disabled={list.loading || list.page >= list.pages}
                onClick={() => list.setPage(list.page + 1)}
              >
                <ChevronRightIcon />
              </Button>
            </nav>
          </div>
        )}
      </div>
      {mirrorEnabled && controlOpen ? (
        <FingerprintControlPanel windows={browsers.mirrorWindows} initialId={initialWindow}
          tags={labels.tags} annotations={labels.annotations} options={state.data?.options ?? []}
          unsupported={browsers.running.size > 0}
          pendingIds={browsers.pending}
          onLaunch={id => void browsers.open(id)}
          onStop={id => void browsers.close(id)}
          returnFocus={controlReturnFocus}
          onClose={closeControl} />
      ) : null}
      {importing && (
        <ProfileImportDialog
          state={state}
          tags={labels.tags.map((tag) => tag.name)}
          returnFocus={importButton}
          onClose={() => {
            state.clearError()
            setImporting(false)
          }}
          onSaved={() => {
            labels.reload()
            list.reload('last')
          }}
          prepareCreate={async () => {
            const target = await kernels.forEditor()
            if (!target || (!target.installed && !target.draft)) return null
            const catalog = await kernel.ensure(target.milestone)
            return catalog && ((name: string) => createFingerprintDraft(() => name, catalog, target.milestone))
          }}
        />
      )}
      <AlertDialog
        open={Boolean(removing)}
        onOpenChange={(open) => {
          if (!open && !state.busy) setRemoving(null)
        }}
      >
        <AlertDialogContent
          initialFocus={deleteCancel}
          finalFocus={() =>
            deleteTrigger.current?.isConnected ? deleteTrigger.current : newButton.current
          }
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {removing && removing.length > 1 ? t('删除 {count} 个配置？', { count: removing.length }) : t('删除配置？')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {removing && removingNames(removing, t)}
              <br />
              {t('删除后将关闭此浏览器，并移除配置及本机浏览器数据。')}
              <br />
              {t('直接打开时保存的登录状态和缓存一起删除；正在运行的浏览器会先关闭。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel ref={deleteCancel} disabled={state.busy}>
              {t('取消')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={state.busy}
              onClick={() => {
                if (removing) void remove(removing)
              }}
            >
              {t(state.busy ? '删除中…' : '确认删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {managing && <LabelManagerDialog kind={managing} labels={labels} onClose={() => setManaging(null)} />}
      {bulkLabel && !managing && (
        <FingerprintBulkLabelDialog kind={bulkLabel.kind} ids={bulkLabel.ids} labels={labels}
          disabled={!ready || state.busy} returnFocus={menuTrigger}
          onClose={() => setBulkLabel(null)} onManage={() => setManaging(bulkLabel.kind)} />
      )}
      {cacheOf && (
        <FingerprintCacheDialog
          id={cacheOf.id}
          name={cacheOf.name}
          running={browsers.running.has(cacheOf.id) || browsers.pending.has(cacheOf.id)}
          onStop={() => void browsers.close(cacheOf.id)}
          onClose={() => setCacheOf(null)}
        />
      )}
      {syncOf && (
        <FingerprintSyncDialog
          profiles={syncOf}
          state={state}
          occupied={(id) => browsers.running.has(id) || browsers.pending.has(id) || leases.has(id)}
          onClose={() => setSyncOf(null)}
          onDone={(failed) => {
            selection.select(syncOf.filter(({ id }) => !failed.has(id)).map(({ id }) => id), false)
            list.reload()
          }}
        />
      )}
      {proxyOf && (
        <FingerprintProxyDialog profiles={proxyOf} running={browsers.running} state={state} onClose={() => setProxyOf(null)}
          onDone={(saved, failed) => {
            browsers.markEdited(saved)
            list.reload()
            toast.add({
              type: 'success',
              title: proxyOf.length === 1 ? t('代理已修改。') : t('已修改 {count} 个配置的代理。', { count: saved.length }),
              ...(saved.some((profile) => browsers.running.has(profile.id)) && {
                description: t('正在运行的浏览器关闭后重新打开才会使用新配置。'),
              }),
            })
            const [first] = failed
            if (first)
              toast.add({
                ...errorToast,
                title: t('{count} 个配置的代理修改失败', { count: failed.length }),
                description: `${first.name}：${t(first.message)}`,
              })
          }} />
      )}
      {editing && (
        <FingerprintEditor
          key={editing.profile.id}
          initial={editing.profile}
          catalog={editing.catalog}
          initialSection={editing.section}
          phase={browsers.phases.get(editing.profile.id)}
          retrySync={{
            open: () => openProfile(editing.profile),
            disabled: !browsers.available || browsers.pending.has(editing.profile.id) || browsers.conflicts.status !== 'ready',
            conflict: Boolean(browsers.conflicts.data?.some((entry) => entry.id === editing.profile.id && !entry.choice)),
          }}
          isNew={isNew}
          returnFocus={returnFocus.current?.isConnected ? returnFocus : newButton}
          state={state}
          onSaved={(profile) => {
            browsers.markEdited([profile])
            list.reload(isNew ? 'last' : undefined)
            toast.add({
              type: 'success',
              title: t(isNew ? '配置已创建。' : '配置已保存。'),
              ...(browsers.running.has(profile.id) && {
                description: t('正在运行的浏览器关闭后重新打开才会使用新配置。'),
              }),
            })
          }}
          onClose={() => {
            state.clearError()
            setEditing(null)
          }}
        />
      )}
    </Page>
  )
}
