import { useAccount } from '@/providers/account-provider'
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowUpCircleIcon, CircleMinusIcon, CopyIcon, ExternalLinkIcon, MoreHorizontalIcon, PlayIcon, SettingsIcon, SquarePenIcon, SquareIcon,
  Trash2Icon,
} from 'lucide-react'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@solipaw/ui/components/dropdown-menu'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Sheet, SheetHeader, SheetTitle } from '@solipaw/ui/components/sheet'
import { toast } from '@solipaw/ui/components/toast'
import { cn } from '@solipaw/ui/lib/utils'
import {
  HeadCheckbox, hide, ListBody, ListCell, ListFrame, ListHead, ListHeader, ListRow, ListTable, RowCheckbox, RowIconButton,
  SelectionToolbar, ToolbarButton, ToolbarDock, useListSelection,
} from '@/components/list-table'
import { useAnimatedSheet } from '@/components/floating-sheet'
import { EditorSheetContent } from '@/components/secondary-panel'
import { SheetSection } from '@/components/sheet-section'
import { useLocale } from '@/i18n/locale-provider'
import { formatBytes, formatDateTime } from '../../fingerprints/_lib/fingerprint-format'
import { extensionSourceLabel } from '../../_components/extension-add-dialog'
import type { ExtensionGroup } from '../_lib/extension-groups'
import { ConfigPickerDialog, type ConfigMember, type ConfigPick } from './config-picker-dialog'
import { ExtensionIcon } from './extension-icon'

/** 应用商店的详情页：只带 ID 也能打开，商店会跳到带名字的地址。 */
const storeUrl = (chromeId: string) => `https://chromewebstore.google.com/detail/${chromeId}`

const Count = ({ value }: { value: number }) => <span className="text-muted-foreground font-normal tabular-nums">{value}</span>

/**
 * 扩展详情（右侧悬浮抽屉），排法和任务详情、配置编辑器一样（docs/frontend-ui.md“抽屉编辑器的分区”）：
 *
 * - 标题栏：图标、名称、最新版本，下面一行来源和扩展 ID（可复制）；右侧是主操作“设置配置”和“更多”（应用商店来的有
 *   “在应用商店查看”；“删除扩展”只在没有配置在用时可用）。没有底部操作栏。
 * - 正文：描述，然后“使用中的配置”“版本”两个分区，不套框。不放指标条：个数在分区标题里，大小和上传时间在版本表里。
 *   有配置装着旧版本时，配置分区顶上是一行浅底提示加“全部升级到 vX”。
 * - 两个表按列表规范（components/list-table.tsx）：勾选后的操作在抽屉底部的工具栏里，同一时间只有一个（勾另一个表会清掉
 *   前一个）。配置：升级（只算装旧版本的）、卸下；版本：删除，有配置在用的版本不能勾。数据变了（升级、卸下、删除之后）勾选
 *   清空，取消确认时勾选还在。
 * - 使用中的配置每行标出是否运行中，行尾是打开或关闭这个配置的浏览器、打开配置（配置编辑器的“扩展”分区）。
 * - 整个扩展被删掉（`gone`）时播完收起动画再关。
 */
export function ExtensionDetailSheet({ group, gone, busy, browsers, onAssign, onEditConfig, onUpgrade, onUninstall, onDelete, onClose }: {
  group: ExtensionGroup
  /** 扩展已经不在列表里（刚删掉）：收起抽屉。 */
  gone: boolean
  busy: boolean
  browsers: ConfigBrowsers
  /** 设置哪些配置装着它（`ConfigPickerDialog` 的 `set`）。 */
  onAssign(pick: ConfigPick): Promise<boolean>
  /** 打开这个配置的编辑器（扩展分区）。 */
  onEditConfig(fingerprintId: string): void
  /** 把这些配置装的版本换成最新版本。 */
  onUpgrade(fingerprintIds: string[]): void
  onUninstall(fingerprintIds: string[]): void
  onDelete(extensionIds: string[]): void
  onClose(): void
}) {
  const { t } = useLocale()
  const sheet = useAnimatedSheet(onClose)
  const [picking, setPicking] = useState(false)
  const members = useMemo(() => new Map<string, ConfigMember>(group.configs.map((row) => [
    row.fingerprintId,
    { outdated: row.outdated, version: group.versions.find((item) => item.id === row.extensionId)?.version ?? '' },
  ])), [group])
  const { close } = sheet
  const { latest } = group
  useEffect(() => {
    if (gone) close()
  }, [gone, close])

  return (
    <Sheet open={sheet.open} onOpenChange={(open) => !open && !busy && close()} onOpenChangeComplete={sheet.onOpenChangeComplete}>
      <EditorSheetContent width="44rem" showCloseButton={!busy}>
        <SheetHeader className="flex-row items-start gap-3 border-b pr-12">
          <ExtensionIcon icon={latest.icon} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <SheetTitle className="truncate">{latest.name}</SheetTitle>
              <Badge variant="secondary" className="shrink-0 font-mono text-xs font-normal">{latest.version}</Badge>
            </div>
            <p className="text-muted-foreground mt-0.5 flex min-w-0 items-center gap-1.5 text-xs">
              <span className="shrink-0">{t(extensionSourceLabel(latest.source))}</span>
              <span aria-hidden="true" className="opacity-45">·</span>
              <span className="truncate font-mono">{group.chromeId}</span>
              <RowIconButton size="icon-xs" className="-my-1 shrink-0" label={t('复制扩展 ID')}
                onClick={() => void navigator.clipboard.writeText(group.chromeId).then(() => toast.add({ type: 'success', title: t('已复制') }))}>
                <CopyIcon className="size-3" />
              </RowIconButton>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button size="sm" disabled={busy} aria-haspopup="dialog" aria-expanded={picking} onClick={() => setPicking(true)}><SettingsIcon />{t('设置配置')}</Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={t('更多操作：{name}', { name: latest.name })} />}>
                <MoreHorizontalIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-40">
                {latest.source === 'store' ? (
                  <>
                    <DropdownMenuItem onClick={() => window.open(storeUrl(group.chromeId), '_blank', 'noopener,noreferrer')}>
                      <ExternalLinkIcon />{t('在应用商店查看')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                ) : null}
                <DropdownMenuItem variant="destructive" disabled={busy || group.configs.length > 0}
                  onClick={() => onDelete(group.versions.map((item) => item.id))}>
                  <Trash2Icon />{t('删除扩展')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </SheetHeader>
        <ToolbarDock>
          <ScrollArea className="min-h-0 flex-1" contentClassName="space-y-5 px-4 py-4 sm:px-6 group-data-docked/dock:pb-20">
            {latest.description ? <p className="text-muted-foreground text-sm leading-relaxed break-words">{latest.description}</p> : null}
            <ConfigsSection group={group} busy={busy} browsers={browsers} onEditConfig={onEditConfig} onUpgrade={onUpgrade}
              onUninstall={onUninstall} onAssign={() => setPicking(true)} />
            <VersionsSection group={group} busy={busy} onDelete={onDelete} />
          </ScrollArea>
        </ToolbarDock>
        {picking && (
          <ConfigPickerDialog
            mode="set"
            title={t('设置装 {name} 的配置', { name: latest.name })}
            members={members}
            running={browsers.running}
            busy={busy}
            onPick={onAssign}
            onClose={() => setPicking(false)}
          />
        )}
      </EditorSheetContent>
    </Sheet>
  )
}

/** 配置的浏览器开着没有、正在开关的，以及打开、关闭（`useFingerprintBrowsers`）。 */
export type ConfigBrowsers = {
  available: boolean
  running: ReadonlySet<string>
  pending: ReadonlySet<string>
  open(id: string): Promise<void>
  close(id: string): Promise<void>
}

/** 使用中的配置：装旧版本的版本号标琥珀色；行尾打开或关闭浏览器、打开配置。 */
function ConfigsSection({ group, busy, browsers, onEditConfig, onUpgrade, onUninstall, onAssign }: {
  group: ExtensionGroup
  busy: boolean
  browsers: ConfigBrowsers
  onEditConfig(fingerprintId: string): void
  onUpgrade(fingerprintIds: string[]): void
  onUninstall(fingerprintIds: string[]): void
  onAssign(): void
}) {
  const { t } = useLocale()
  const { latest, configs } = group
  const versionOf = new Map(group.versions.map((item) => [item.id, item.version]))
  const ids = configs.map((row) => row.fingerprintId)
  const selection = useListSelection(ids, configs.map((row) => `${row.fingerprintId}:${row.extensionId}`).join())
  const chosen = configs.filter((row) => selection.has(row.fingerprintId))
  const outdatedChosen = chosen.filter((row) => row.outdated).map((row) => row.fingerprintId)
  const runningCount = configs.filter((row) => browsers.running.has(row.fingerprintId)).length
  return (
    <SheetSection title={<>{t('使用中的配置')}<Count value={configs.length} /></>}>
      {runningCount ? (
        <p className="text-muted-foreground text-xs">{t('{count} 个正在运行：扩展在浏览器启动时加载，改动后重新打开才生效。', { count: runningCount })}</p>
      ) : null}
      {group.outdated ? (
        <div className="bg-muted/50 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg py-2 pr-2 pl-3 text-sm">
          <span aria-hidden className="bg-warning size-2 shrink-0 rounded-full" />
          <span className="min-w-0 flex-1">{t('{count} 个配置装着旧版本', { count: group.outdated })}</span>
          <Button size="xs" variant="outline" disabled={busy}
            onClick={() => onUpgrade(configs.filter((row) => row.outdated).map((row) => row.fingerprintId))}>
            <ArrowUpCircleIcon />{t('全部升级到 {version}', { version: latest.version })}
          </Button>
        </div>
      ) : null}
      {configs.length ? (
        <ListFrame toolbar={chosen.length > 0 && (
          <SelectionToolbar label={t('已选 {count}', { count: chosen.length })} onClear={selection.clear}>
            <ToolbarButton icon={<ArrowUpCircleIcon />} label={t('升级')} count={outdatedChosen.length}
              disabled={busy || !outdatedChosen.length} onClick={() => onUpgrade(outdatedChosen)} />
            <ToolbarButton icon={<CircleMinusIcon />} label={t('卸下')} disabled={busy}
              onClick={() => onUninstall(chosen.map((row) => row.fingerprintId))} />
          </SelectionToolbar>
        )}>
          <ListTable className="table-fixed" aria-label={t('使用中的配置')}>
            <ListHeader>
              <ListHead className="w-10 pl-3">
                <HeadCheckbox label={t('全选')} all={selection.all} some={selection.some} onChange={(checked) => selection.select(ids, checked)} />
              </ListHead>
              <ListHead className="w-16">{t('序号')}</ListHead>
              <ListHead>{t('名称')}</ListHead>
              <ListHead className="w-28">{t('版本')}</ListHead>
              <ListHead className="w-20 pr-3" aria-label={t('操作')} />
            </ListHeader>
            <ListBody>
              {configs.map((row) => (
                <ListRow key={row.fingerprintId} selected={selection.has(row.fingerprintId)} onToggle={() => selection.toggle(row.fingerprintId)}>
                  <ListCell className="pl-3">
                    <RowCheckbox label={t('选择 {name}', { name: row.name })} checked={selection.has(row.fingerprintId)}
                      onChange={(checked) => selection.select([row.fingerprintId], checked)} />
                  </ListCell>
                  <ListCell className="text-muted-foreground tabular-nums">{row.serial}</ListCell>
                  <ListCell>
                    <span className="flex min-w-0 items-center gap-2">
                      {browsers.running.has(row.fingerprintId)
                        ? <span aria-label={t('运行中')} title={t('运行中')} className="bg-success size-1.5 shrink-0 rounded-full" />
                        : null}
                      <span className="truncate font-medium">{row.name}</span>
                    </span>
                  </ListCell>
                  <ListCell>
                    {row.outdated
                      ? <Badge variant="outline" className="border-warning/35 bg-warning/10 text-warning font-mono font-normal">{versionOf.get(row.extensionId)}</Badge>
                      : <span className="text-muted-foreground font-mono text-xs">{versionOf.get(row.extensionId)}</span>}
                  </ListCell>
                  <ListCell className="pr-3 text-right">
                    <span className="inline-flex items-center">
                      <BrowserButton id={row.fingerprintId} name={row.name} browsers={browsers} />
                      <RowIconButton label={t('打开配置 {name}', { name: row.name })} tip={t('打开配置')}
                        onClick={() => onEditConfig(row.fingerprintId)}>
                        <SquarePenIcon />
                      </RowIconButton>
                    </span>
                  </ListCell>
                </ListRow>
              ))}
            </ListBody>
          </ListTable>
        </ListFrame>
      ) : (
        <div className="bg-muted/50 text-muted-foreground flex flex-col items-center gap-2 rounded-lg py-6 text-center text-sm">
          <p>{t('没有配置在用')}</p>
          <Button size="xs" variant="outline" disabled={busy} aria-haspopup="dialog" onClick={onAssign}><SettingsIcon />{t('设置配置')}</Button>
        </div>
      )}
    </SheetSection>
  )
}

/** 打开或关闭这个配置的浏览器；正在开关时转圈。 */
function BrowserButton({ id, name, browsers }: { id: string; name: string; browsers: ConfigBrowsers }) {
  const { t } = useLocale()
  const running = browsers.running.has(id)
  const pending = browsers.pending.has(id)
  return (
    <RowIconButton label={t(running ? '关闭 {name} 的浏览器' : '打开 {name} 的浏览器', { name })} tip={t(running ? '关闭浏览器' : '打开浏览器')}
      disabled={!browsers.available || pending} aria-busy={pending} onClick={() => void (running ? browsers.close(id) : browsers.open(id))}>
      {pending ? <Spinner /> : running ? <SquareIcon /> : <PlayIcon />}
    </RowIconButton>
  )
}

/** 各版本，新上传的在前。 */
function VersionsSection({ group, busy, onDelete }: { group: ExtensionGroup; busy: boolean; onDelete(extensionIds: string[]): void }) {
  const { t, locale } = useLocale()
  const local = useAccount().location === 'local'
  const { latest, versions } = group
  const users = new Map<string, number>()
  for (const row of group.configs) users.set(row.extensionId, (users.get(row.extensionId) ?? 0) + 1)
  const free = versions.filter((item) => !users.get(item.id)).map((item) => item.id)
  const selection = useListSelection(free, versions.map((item) => `${item.id}:${users.get(item.id) ?? 0}`).join())
  return (
    <SheetSection title={<>{t('版本')}<Count value={versions.length} /></>}>
      <ListFrame toolbar={selection.chosen.length > 0 && (
        <SelectionToolbar label={t('已选 {count}', { count: selection.chosen.length })} onClear={selection.clear}>
          <ToolbarButton destructive icon={<Trash2Icon />} label={t('删除')} disabled={busy} onClick={() => onDelete(selection.chosen)} />
        </SelectionToolbar>
      )}>
        <ListTable className="table-fixed" aria-label={t('版本')}>
          <ListHeader>
            <ListHead className="w-10 pl-3">
              <HeadCheckbox label={t('全选')} all={selection.all} some={selection.some} disabled={!free.length}
                onChange={(checked) => selection.select(free, checked)} />
            </ListHead>
            <ListHead>{t('版本')}</ListHead>
            <ListHead className={cn('w-24', hide.md)}>{t('大小')}</ListHead>
            <ListHead className={cn('w-40', hide.lg)}>{t(local ? '添加时间' : '上传时间')}</ListHead>
            <ListHead className="w-28 pr-3">{t('使用中')}</ListHead>
          </ListHeader>
          <ListBody>
            {versions.map((item) => {
              const count = users.get(item.id) ?? 0
              const label = t('选择 {name}', { name: item.version })
              return (
                <ListRow key={item.id} selected={selection.has(item.id)} onToggle={count ? undefined : () => selection.toggle(item.id)}>
                  <ListCell className="pl-3">
                    {count
                      ? <Checkbox aria-label={label} disabled />
                      : <RowCheckbox label={label} checked={selection.has(item.id)} onChange={(checked) => selection.select([item.id], checked)} />}
                  </ListCell>
                  <ListCell>
                    <span className="flex items-center gap-2">
                      <span className="font-mono text-xs">{item.version}</span>
                      {item.id === latest.id ? <Badge variant="secondary" className="font-normal">{t('最新')}</Badge> : null}
                    </span>
                  </ListCell>
                  <ListCell className={cn('tabular-nums', hide.md)}>{formatBytes(item.size)}</ListCell>
                  <ListCell className={cn('text-muted-foreground tabular-nums', hide.lg)}>{formatDateTime(item.createdAt, locale)}</ListCell>
                  <ListCell className="pr-3 tabular-nums">
                    {count ? t('{count} 个配置', { count }) : <span className="text-muted-foreground">-</span>}
                  </ListCell>
                </ListRow>
              )
            })}
          </ListBody>
        </ListTable>
      </ListFrame>
    </SheetSection>
  )
}
