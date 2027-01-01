import { Link } from 'react-router-dom'
import { useAccount } from '@/providers/account-provider'
import { useEffect, useMemo, useState } from 'react'
import { ArrowUpIcon, DownloadIcon, FolderOpenIcon, RefreshCwIcon, RotateCcwIcon, Trash2Icon, XIcon } from 'lucide-react'
import type { KernelCommand, KernelVersionInfo } from '@solipaw/api/desktop'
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
import { Card, CardContent } from '@solipaw/ui/components/card'
import { Label } from '@solipaw/ui/components/label'
import { Progress } from '@solipaw/ui/components/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@solipaw/ui/components/select'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Switch } from '@solipaw/ui/components/switch'
import { toast } from '@solipaw/ui/components/toast'
import {
  HeadCheckbox, ListBody, ListCell, ListFrame, ListHead, ListHeader, ListRow, ListTable, RowCheckbox, RowIconButton,
  SelectionToolbar, ToolbarButton, hide, useListSelection,
} from '@/components/list-table'
import { useLocale } from '@/i18n/locale-provider'
import { useCore, useCoreQuery, useDesktop } from '@/providers/desktop-provider'
import { useBrowserKernel } from '@/hooks/use-browser-kernel'
import { QueryView } from '@/components/page-layout'
import { formatBytes, homeRelative, kernelRelease, kernelRowStatus, type KernelRowStatus } from '../lib/browser-settings'

type Confirm =
  | { action: 'remove'; versions: KernelVersionInfo[]; blocked: string[] }
  | { action: 'reinstall' | 'usePublished'; version: KernelVersionInfo }

const isRegistered = (version: KernelVersionInfo) => version.localRegistration || version.fileRegistration

/** 设置 → 浏览器 → 内置内核。下载、安装的进度从 `browsers.kernel` 推送；进度结束时重新读一次总览。 */
export function KernelPanel() {
  const { t, locale } = useLocale()
  const { client } = useCore()
  const { bridge } = useDesktop()
  const { account } = useAccount()
  const modes = [
    { value: 'auto', label: t('自动检测') },
    { value: 'custom', label: t('自定义目录') },
    { value: 'off', label: t('关闭外部复用') },
  ]
  const overview = useCoreQuery((core) => core.browsers.kernelOverview())
  const configs = useCoreQuery((core) => core.browsers.kernelConfigs())
  const { states } = useBrowserKernel()
  const [busy, setBusy] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const versions = overview.status === 'ready' ? overview.data.versions : []
  const selection = useListSelection(versions.map((version) => version.milestone))
  // 下载结束（装好、失败、取消）或删掉时状态会变：重新读占用和构建。
  const settled = useMemo(
    () => Object.values(states).filter((state) => state.status !== 'downloading').map((state) => `${state.milestone}:${state.status}`).join(),
    [states]
  )
  const { refresh } = overview
  useEffect(() => {
    if (settled) refresh()
  }, [settled, refresh])

  const run = async (key: string, command: KernelCommand, done?: string) => {
    if (!client) return
    setBusy(key)
    try {
      await client.browsers.kernelCommand(command)
      if (done) toast.add({ type: 'success', title: t(done) })
      overview.refresh()
    } catch (error) {
      toast.add({ type: 'error', title: t(error instanceof Error ? error.message : '操作失败') })
    } finally {
      setBusy(null)
    }
  }
  const remove = async (versions: KernelVersionInfo[]) => {
    if (!client) return
    setRemoving(true)
    const removed: string[] = []
    const failures: string[] = []
    try {
      for (const { milestone, localRegistration, fileRegistration } of versions) {
        const action = localRegistration ? 'unregisterLocal' : fileRegistration ? 'unregisterFile' : 'remove'
        try {
          await client.browsers.kernelCommand({ action, milestone })
          removed.push(milestone)
        } catch (error) {
          failures.push(`${milestone} · ${t(error instanceof Error ? error.message : '操作失败')}`)
        }
      }
      selection.select(removed, false)
      if (removed.length) {
        const title = versions.length === 1
          ? t(isRegistered(versions[0]!) ? '已移除本机登记' : '内核已删除')
          : t('已删除 {count} 个内核', { count: removed.length })
        toast.add({ type: 'success', title })
      }
      if (failures.length) toast.add({
        type: 'error', title: t('{count} 个内核删除失败', { count: failures.length }), description: failures.join('；'),
      })
    } finally {
      refresh()
      setRemoving(false)
    }
  }
  const pickComponent = async () => {
    const directory = await bridge?.pickFolder()
    if (directory) await run('widevine', { action: 'widevine', mode: 'custom', directory })
  }
  const time = (value: number) => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(value)

  return (
    <QueryView query={overview}>
      {(data) => (
        <div className="space-y-4">
          {!account && !data.versions.length && (
            <p className="text-muted-foreground text-sm" role="status">
              {t('可以离线创建配置。下载官方内核需要登录。')}{' '}
              <Link to="/login" className="text-link hover:underline">{t('登录账号')}</Link>
            </p>
          )}
          <Card>
            {/* 左边占用和位置（路径过长时截断），右边三项不换行；窄屏时右边整组换到下一行。 */}
            <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
              <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-6">
                <div className="shrink-0">
                  <div className="text-muted-foreground text-xs">{t('占用')}</div>
                  <div className="leading-6">{formatBytes(data.bytes)}</div>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-muted-foreground text-xs">{t('位置')}</div>
                  <div className="flex h-6 min-w-0 items-center gap-1">
                    <code className="truncate font-mono text-xs" title={data.directory}>{homeRelative(data.directory)}</code>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      title={t('打开文件夹')}
                      aria-label={t('打开文件夹')}
                      onClick={() => void run('reveal', { action: 'reveal' })}
                    >
                      <FolderOpenIcon />
                    </Button>
                  </div>
                </div>
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-4 whitespace-nowrap">
                <div className="flex items-center gap-2">
                  <Label htmlFor="kernel-auto-update" className="text-muted-foreground font-normal">{t('自动更新')}</Label>
                  <Switch
                    id="kernel-auto-update"
                    checked={data.autoUpdate}
                    disabled={busy === 'autoUpdate'}
                    onCheckedChange={(enabled) => void run('autoUpdate', { action: 'autoUpdate', enabled })}
                  />
                </div>
                {data.checkedAt ? <span className="text-muted-foreground">{t('上次检查 {time}', { time: time(data.checkedAt) })}</span> : null}
                <Button size="sm" variant="outline" disabled={busy === 'check'} onClick={() => void run('check', { action: 'check' })}>
                  {busy === 'check' ? <Spinner /> : <RefreshCwIcon />} {t('检查更新')}
                </Button>
              </div>
            </CardContent>
          </Card>
          {data.widevine && <Card>
            <CardContent className="flex flex-wrap items-center gap-3 text-sm">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  Widevine CDM
                  <Badge variant="secondary">{data.widevine.mode === 'off' ? t('关闭外部复用') : data.widevine.version ? t('组件已验证') : t('未找到可信组件')}</Badge>
                </div>
                <p className="text-muted-foreground text-xs" role="status">
                  {data.widevine.source === 'cache' ? t('本机缓存') : data.widevine.source === 'custom' ? t('自定义目录') : data.widevine.source}
                  {data.widevine.version && ` ${data.widevine.version} · `}{data.widevine.arch}
                </p>
                <p className="text-muted-foreground text-xs">
                  {data.widevine.supported.length
                    ? t('支持的内核 {kernels}，下次启动时应用。', { kernels: data.widevine.supported.join(', ') })
                    : t('尚未检测到支持外部组件的内核。')}
                </p>
              </div>
              <Select items={modes} value={data.widevine.mode} disabled={busy === 'widevine'}
                onValueChange={(mode) => {
                  if (mode === 'custom') void pickComponent()
                  else if (mode === 'off' || mode === 'auto') void run('widevine', { action: 'widevine', mode })
                }}>
                <SelectTrigger aria-label="Widevine CDM" className="w-36"><SelectValue /></SelectTrigger>
                <SelectContent>{modes.map(({ value, label }) =>
                  <SelectItem key={value} value={value} disabled={value === 'custom' && !bridge}>{label}</SelectItem>)}</SelectContent>
              </Select>
              {data.widevine.mode === 'custom' &&
                <Button variant="outline" size="sm" disabled={!bridge || !!busy} onClick={() => void pickComponent()}><FolderOpenIcon />{t('选择…')}</Button>}
              <Button variant="outline" size="sm" disabled={!!busy || data.widevine.mode === 'off'} onClick={refresh}>
                <RefreshCwIcon />{t('重新检测')}
              </Button>
            </CardContent>
          </Card>}
          <Card className="gap-0 py-0">
            <ListFrame className="p-2" toolbar={selection.some ? (() => {
              const chosen = data.versions.filter((version) => selection.has(version.milestone))
              const rows = chosen.map((version) => ({ version, status: kernelRowStatus(version, states[version.milestone]) }))
              // 能下载或更新的：没装、下载失败、有新版本；正在下载、安装的不算。
              const fetchable = rows.filter(({ version, status }) =>
                status.kind === 'outdated' || status.kind === 'failed' || (status.kind === 'missing' && version.available))
              const idle = ({ version, status }: typeof rows[number]) =>
                busy !== version.milestone && status.kind !== 'downloading' && status.kind !== 'installing' && !version.running
              const removable = rows.filter((row) => idle(row) && (row.version.installed?.managed || isRegistered(row.version)))
              const one = rows.length === 1 ? rows[0]! : null
              const registered = one?.version.localRegistration === true
              const replaceable = registered && one.version.available && idle(one)
              const reinstallable = one && idle(one) && (one.version.installed?.managed || replaceable)
              return (
                <SelectionToolbar label={t('已选 {count}', { count: chosen.length })} onClear={selection.clear}>
                  <ToolbarButton icon={registered ? <ArrowUpIcon /> : <DownloadIcon />} label={t(registered ? '更新' : '下载')}
                    title={t(registered ? '使用当前发布版' : '下载或更新')} count={registered ? undefined : fetchable.length}
                    disabled={removing || (registered ? !replaceable : !fetchable.length)}
                    onClick={() => registered && one
                      ? setConfirm({ action: 'usePublished', version: one.version })
                      : fetchable.forEach(({ version, status }) =>
                        void run(version.milestone, { action: status.kind === 'outdated' ? 'update' : 'install', milestone: version.milestone }))} />
                  {/* 重新安装、打开所在位置只对一个版本。 */}
                  <ToolbarButton icon={<RotateCcwIcon />} label={t('重装')} title={t('重新安装')} disabled={removing || !reinstallable}
                    onClick={() => one && setConfirm({ action: 'reinstall', version: one.version })} />
                  <ToolbarButton icon={<FolderOpenIcon />} label={t('目录')} title={t('打开所在位置')} disabled={!one?.version.installed}
                    onClick={() => one && void run(one.version.milestone, { action: 'reveal', milestone: one.version.milestone })} />
                  <ToolbarButton icon={<Trash2Icon />} label={t('删除')} destructive disabled={removing || !removable.length}
                    count={rows.length > 1 ? removable.length : undefined} aria-busy={removing}
                    onClick={() => setConfirm({
                      action: 'remove',
                      versions: removable.map(({ version }) => version),
                      blocked: rows.filter((row) => !removable.includes(row)).map(({ version }) => version.milestone),
                    })} />
                </SelectionToolbar>
              )
            })() : null}>
              <ListTable aria-label={t('内置内核')}>
                <ListHeader>
                  <ListHead className="w-10 pl-3">
                    <HeadCheckbox label={t('全选')} all={selection.all} some={selection.some}
                      onChange={(checked) => selection.select(data.versions.map((version) => version.milestone), checked)} />
                  </ListHead>
                  <ListHead className="w-10 px-1" aria-label={t('下载或更新')} />
                  <ListHead className="pl-2">{t('版本')}</ListHead>
                  <ListHead className={columns.status}>{t('状态')}</ListHead>
                  <ListHead className={columns.bytes}>{t('占用')}</ListHead>
                  <ListHead className={`pr-3 ${columns.usage}`}>{t('使用')}</ListHead>
                </ListHeader>
                <ListBody>
                  {data.versions.map((version) => (
                    <KernelRow
                      key={version.milestone}
                      version={version}
                      status={kernelRowStatus(version, states[version.milestone])}
                      configs={configs.status === 'ready' ? (configs.data[version.milestone]?.length ?? 0) : null}
                      busy={removing || busy === version.milestone}
                      selected={selection.has(version.milestone)}
                      onSelect={(checked) => selection.select([version.milestone], checked)}
                      onToggle={() => selection.toggle(version.milestone)}
                      onUsePublished={() => setConfirm({ action: 'usePublished', version })}
                      run={(command, done) => void run(version.milestone, command, done)}
                    />
                  ))}
                </ListBody>
              </ListTable>
            </ListFrame>
            {data.stale.count ? (
              <div className="flex items-center gap-2 px-4 pt-0.5 pb-2.5 text-sm">
                <span className="text-muted-foreground">
                  {t('旧构建 {count} 个 · {size}', { count: data.stale.count, size: formatBytes(data.stale.bytes) })}
                </span>
                <Button size="sm" variant="ghost" disabled={busy === 'clean'} onClick={() => void run('clean', { action: 'clean' }, '旧构建已清理')}>
                  {t('清理')}
                </Button>
              </div>
            ) : null}
          </Card>
          <KernelConfirm
            confirm={confirm}
            configs={configs.status === 'ready' ? configs.data : null}
            onClose={() => setConfirm(null)}
            onConfirm={(value) => {
              setConfirm(null)
              if (value.action === 'remove') void remove(value.versions)
              else void run(value.version.milestone, {
                action: value.version.localRegistration ? 'usePublished' : value.action, milestone: value.version.milestone,
              })
            }}
          />
        </div>
      )}
    </QueryView>
  )
}

/** 列的优先级：先藏占用，再藏使用，最后藏状态（见 `ListFrame`）。 */
const columns = { status: hide.md, bytes: hide.xl, usage: hide.lg }

function KernelRow({
  version,
  status,
  configs,
  busy,
  selected,
  onSelect,
  onToggle,
  onUsePublished,
  run,
}: {
  version: KernelVersionInfo
  status: KernelRowStatus
  configs: number | null
  busy: boolean
  selected: boolean
  onSelect: (checked: boolean) => void
  onToggle: () => void
  onUsePublished: () => void
  run: (command: KernelCommand, done?: string) => void
}) {
  const { t } = useLocale()
  const { milestone, installed } = version
  const working = busy || status.kind === 'downloading' || status.kind === 'installing'
  const running = version.running > 0
  const detail = [version.firefoxVersion && `Firefox ${version.firefoxVersion}`, version.chromium && `Chromium ${version.chromium}`, installed?.build && kernelRelease(installed.build)].filter(Boolean).join(' · ')
  // 第二列的主操作随状态变：下载中可以取消，有新版本可以更新，没装或失败可以下载。
  const primary =
    status.kind === 'downloading' ? { label: '取消下载 {name}', icon: <XIcon />, command: 'cancel' as const, disabled: busy && !version.localRegistration }
    : status.kind === 'outdated' ? { label: '更新 {name}', icon: <ArrowUpIcon />, command: 'update' as const, disabled: working }
    : (status.kind === 'manual' || status.kind === 'localMissing') && version.localRegistration && version.available
      ? { label: '更新 {name}', icon: <ArrowUpIcon />, command: 'usePublished' as const, disabled: working || running }
    : status.kind === 'failed' ? { label: '重试下载 {name}', icon: <RotateCcwIcon />, command: 'install' as const, disabled: working }
    : status.kind === 'missing' ? { label: '下载 {name}', icon: <DownloadIcon />, command: 'install' as const, disabled: working || !version.available }
    : null
  return (
    <ListRow selected={selected} onToggle={onToggle}>
      <ListCell className="py-2.5 pl-3">
        <RowCheckbox label={t('选择 {name}', { name: milestone })} checked={selected} onChange={onSelect} />
      </ListCell>
      <ListCell className="px-1 py-2.5">
        {primary ? (
          <RowIconButton label={t(primary.label, { name: milestone })} disabled={primary.disabled}
            className={status.kind === 'outdated' ? 'bg-primary/15 text-primary hover:bg-primary/25 rounded-full' : 'bg-muted rounded-full'}
            onClick={() => primary.command === 'usePublished' ? onUsePublished() : run({ action: primary.command, milestone })}>
            {primary.icon}
          </RowIconButton>
        ) : null}
      </ListCell>
      <ListCell className="py-2.5 pl-2">
        <div className="flex items-center gap-2">
          <span className="font-semibold">{milestone}</span>
        </div>
        {detail ? <div className="text-muted-foreground font-mono text-xs">{detail}</div> : null}
      </ListCell>
      <ListCell className={`py-2.5 ${columns.status}`}>
        <KernelStatus status={status} />
        {(status.kind === 'manual' || status.kind === 'localMissing') && !version.fileRegistration && (!version.localRegistration || !version.available) && (
          <div className="text-muted-foreground mt-1 text-xs">
            {t(version.localRegistration ? '当前平台没有此版本的发布包' : '外部配置指定，请在原位置管理')}
          </div>
        )}
        {installed && version.error && status.kind !== 'downloading' && status.kind !== 'installing' ? (
          <p className="text-destructive mt-1 max-w-64 truncate text-xs" title={version.error}>{t(version.error)}</p>
        ) : null}
      </ListCell>
      <ListCell className={`text-muted-foreground py-2.5 ${columns.bytes}`}>{installed && installed.managed ? formatBytes(installed.bytes) : '—'}</ListCell>
      <ListCell className={`py-2.5 pr-3 ${columns.usage}`}>
        <div>{configs === null ? '—' : t('{count} 个配置', { count: configs })}</div>
        {running ? <Badge variant="secondary" className="-ml-[9px] mt-1">{t('{count} 个运行中', { count: version.running })}</Badge> : null}
      </ListCell>
    </ListRow>
  )
}

function KernelStatus({ status }: { status: KernelRowStatus }) {
  const { t } = useLocale()
  switch (status.kind) {
    case 'downloading': {
      const percent = Math.floor((status.received * 100) / status.total)
      return (
        <div className="w-44 space-y-1">
          <div className="text-muted-foreground text-xs">
            {t('下载中 {percent}% · {received} / {total}', { percent, received: formatBytes(status.received), total: formatBytes(status.total) })}
          </div>
          <Progress value={percent} aria-label={t('下载进度')} />
        </div>
      )
    }
    case 'installing':
      return <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm"><Spinner />{t('正在安装…')}</span>
    case 'localMissing':
      return <Badge variant="outline">{t('本机程序不可用')}</Badge>
    case 'manual':
      return <Badge variant="outline">{t('手动指定')}</Badge>
    case 'outdated':
      return <Badge variant="outline" className="border-warning/40 text-warning">{t('可更新 → {version}', { version: kernelRelease(status.latest) })}</Badge>
    case 'latest':
      return <Badge variant="secondary">{t('已是最新')}</Badge>
    case 'installed':
      return <Badge variant="secondary">{t('已安装')}</Badge>
    case 'failed':
      return <Badge variant="destructive" title={status.error}>{t('下载失败')}</Badge>
    case 'missing':
      return <Badge variant="outline">{t('未安装')}</Badge>
  }
}

function KernelConfirm({
  confirm,
  configs,
  onClose,
  onConfirm,
}: {
  confirm: Confirm | null
  /** 读不到配置库时为 null。 */
  configs: Record<string, { id: string; serial: number; name: string }[]> | null
  onClose: () => void
  onConfirm: (confirm: Confirm) => void
}) {
  const { t } = useLocale()
  const remove = confirm?.action === 'remove'
  const versions = remove ? confirm.versions : []
  const singleRemoval = remove && versions.length === 1 && !confirm.blocked.length ? versions[0] : undefined
  const version = remove ? singleRemoval : confirm?.version
  const registered = version && isRegistered(version)
  const managed = versions.filter((item) => !isRegistered(item))
  const size = formatBytes(managed.reduce((total, item) => total + (item.installed?.bytes ?? 0), 0))
  const affected = configs && versions.flatMap((item) => configs[item.milestone] ?? [])
  const update = confirm?.action === 'usePublished'
  return (
    <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {remove && !singleRemoval ? t('删除所选的 {count} 个内核？', { count: versions.length })
              : t(remove ? (registered ? '移除 {name} 的本机登记？' : '删除内核 {name}？') : update ? '将 {name} 更新为发布版？' : '重新安装 {name}？', { name: version?.milestone ?? '' })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {remove ? [
              !singleRemoval && t('将移除 {versions}。', { versions: versions.map((item) => item.milestone).join(', ') }),
              managed.length > 0 && t('释放 {size}。使用已删除内核的配置下次启动时会重新下载。', { size }),
              managed.length < versions.length && t('手动指定的内核将移除登记，保留本机程序和配置数据。'),
              confirm.blocked.length > 0 && t('当前无法删除 {versions}。', { versions: confirm.blocked.join(', ') }),
            ].filter(Boolean).join(' ')
              : registered
                ? t('验证已有的发布版，或下载并验证后再切换；保留本机程序和配置数据。')
                : t('删掉本机文件后重新下载。')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove && affected === null ? (
          <p className="text-muted-foreground text-sm">{t('无法读取使用所选内核的配置。')}</p>
        ) : remove && affected?.length ? (
          <ul className="max-h-40 divide-y overflow-auto rounded-md border text-sm" aria-label={t('使用所选内核的配置')}>
            {affected.map((config) => (
              <li key={config.id} className="flex gap-2 px-3 py-1.5">
                <span className="text-muted-foreground tabular-nums">#{config.serial}</span>
                <span className="truncate">{config.name}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
          <AlertDialogAction variant={remove ? 'destructive' : 'default'} onClick={() => confirm && onConfirm(confirm)}>
            {t(remove ? (registered ? '移除登记' : '删除') : update ? '更新' : '重新安装')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
