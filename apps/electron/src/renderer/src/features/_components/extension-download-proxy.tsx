import { useState, type ReactNode } from 'react'
import { CheckIcon, ChevronsUpDownIcon, GlobeIcon, LayersIcon, ServerIcon, SettingsIcon } from 'lucide-react'
import type { ExtensionDownloadProxy } from '@solipaw/api/desktop'
import { proxyPoolRefSchema, type ProxyPoolEntry, type ProxyPoolRef } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@solipaw/ui/components/command'
import { Popover, PopoverContent, PopoverTrigger } from '@solipaw/ui/components/popover'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'
import { useProxyPool } from '../_hooks/use-proxy-pool'
import { proxyStatus, splitServer } from '../proxies/_lib/proxy-pool-view'

/**
 * 从应用商店下载扩展走哪条路（docs/fingerprint-extensions.md#下载代理）：直连、代理配置里的一个代理或一个分组，
 * 或（只在配置编辑器里）这个配置自己的代理。
 */
export type DownloadRoute = { kind: 'direct' } | { kind: 'config' } | { kind: 'pool'; ref: ProxyPoolRef }

const STORAGE_KEY = 'solipaw.extensions.download-proxy'
const UNGROUPED = '\u0000'

/** 这台电脑上次选的（直连或代理配置里的）；没有或读不懂时直连。 */
export function storedDownloadRoute(): DownloadRoute {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const ref = raw ? proxyPoolRefSchema.safeParse(JSON.parse(raw)) : null
    return ref?.success ? { kind: 'pool', ref: ref.data } : { kind: 'direct' }
  } catch {
    return { kind: 'direct' }
  }
}

/** 记下这次选的；配置自己的代理跟着配置走，不记。 */
export function storeDownloadRoute(route: DownloadRoute) {
  try {
    if (route.kind === 'pool') window.localStorage.setItem(STORAGE_KEY, JSON.stringify(route.ref))
    else if (route.kind === 'direct') window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // 存不下（隐私模式等）只是下次要重新选。
  }
}

/** 选择换成 `stageWebStoreExtension` 的 `proxy`；直连时省略。 */
export function downloadProxyOf(route: DownloadRoute, configProxy: ExtensionDownloadProxy | undefined): ExtensionDownloadProxy | undefined {
  if (route.kind === 'pool') return { kind: 'pool', ref: route.ref }
  return route.kind === 'config' ? configProxy : undefined
}

const sameRoute = (a: DownloadRoute, b: DownloadRoute) => JSON.stringify(a) === JSON.stringify(b)

/** 池里一个代理的检测结果：延迟、不可用或未检测。 */
function EntryStatus({ entry }: { entry: ProxyPoolEntry }) {
  const { t } = useLocale()
  const status = proxyStatus(entry, Date.now())
  if (status === 'ok') return <span className="tabular-nums">{t('{ms} 毫秒', { ms: entry.check!.latencyMs ?? 0 })}</span>
  if (status === 'failed') return <span className="text-destructive">{t('不可用')}</span>
  return <span>{t('未检测')}</span>
}

/**
 * 下载代理的选择（添加扩展弹窗的“Chrome 应用商店”页签）：可搜索的弹出列表，代理按分组列出，带地址和最近的检测结果；
 * 下面一行说明当前这条路。代理配置在“代理配置”页里管理，这里只选。
 */
export function DownloadProxyPicker({ value, onChange, configLabel, disabled = false }: {
  value: DownloadRoute
  onChange(route: DownloadRoute): void
  /** 配置编辑器里这个配置的代理（比如“代理配置 · 名称”）；省略时没有这一项。 */
  configLabel?: string | undefined
  disabled?: boolean
}) {
  const { t } = useLocale()
  const pool = useProxyPool()
  const [open, setOpen] = useState(false)
  const byGroup = new Map<string, ProxyPoolEntry[]>()
  for (const entry of pool.entries) byGroup.set(entry.group ?? UNGROUPED, [...(byGroup.get(entry.group ?? UNGROUPED) ?? []), entry])
  const ref = value.kind === 'pool' ? value.ref : undefined
  const proxy = ref?.kind === 'proxy' ? pool.entries.find((entry) => entry.id === ref.id) : undefined
  const members = ref?.kind === 'group' ? byGroup.get(ref.group) ?? [] : []
  /** 选的代理或分组已经不在代理配置里了（被删掉）。 */
  const missing = pool.loaded && Boolean(ref) && (ref?.kind === 'proxy' ? !proxy : !members.length)

  const label = value.kind === 'direct' ? t('直连')
    : value.kind === 'config' ? t('这个配置的代理')
      : ref?.kind === 'group' ? t('分组：{group}', { group: ref.group })
        : proxy?.name ?? (pool.loaded ? t('代理已不在代理配置里') : '…')
  const pick = (route: DownloadRoute) => {
    setOpen(false)
    if (!sameRoute(route, value)) onChange(route)
  }
  const item = (route: DownloadRoute, key: string, children: ReactNode, keywords: string[]) => (
    <CommandItem key={key} value={key} keywords={keywords} onSelect={() => pick(route)}>
      {children}
      <CheckIcon className={cn('ml-auto size-4', sameRoute(route, value) ? 'opacity-100' : 'opacity-0')} aria-hidden />
    </CommandItem>
  )

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={
          <Button type="button" size="sm" variant="outline" disabled={disabled} aria-label={t('下载代理：{name}', { name: label })}
            className={cn('w-full min-w-0 justify-start font-normal', missing && 'border-destructive/50 text-destructive')} />
        }>
          {value.kind === 'direct' ? <GlobeIcon /> : value.kind === 'config' ? <SettingsIcon /> : ref?.kind === 'group' ? <LayersIcon /> : <ServerIcon />}
          <span className="min-w-0 flex-1 truncate text-left">{label}</span>
          <ChevronsUpDownIcon className="opacity-50" />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--anchor-width) min-w-72 p-0">
          <Command>
            <CommandInput placeholder={t('搜索代理名称、地址或分组')} />
            <CommandList className="max-h-72">
              <CommandEmpty>{t('没有匹配的代理')}</CommandEmpty>
              <CommandGroup>
                {item({ kind: 'direct' }, 'direct', <><GlobeIcon />{t('直连')}</>, [t('直连')])}
                {configLabel ? item({ kind: 'config' }, 'config', (
                  <span className="flex min-w-0 flex-col">
                    <span>{t('这个配置的代理')}</span>
                    <span className="text-muted-foreground truncate text-xs">{configLabel}</span>
                  </span>
                ), [t('这个配置的代理'), configLabel]) : null}
              </CommandGroup>
              {pool.groups.length ? (
                <CommandGroup heading={t('按分组挑选（用连得通的）')}>
                  {pool.groups.map((group) => item({ kind: 'pool', ref: { kind: 'group', group } }, `group:${group}`, (
                    <>
                      <LayersIcon />
                      <span className="min-w-0 flex-1 truncate">{group}</span>
                      <span className="text-muted-foreground text-xs tabular-nums">{t('{count} 个代理', { count: byGroup.get(group)?.length ?? 0 })}</span>
                    </>
                  ), [group]))}
                </CommandGroup>
              ) : null}
              {[...byGroup.entries()].map(([group, entries]) => (
                <CommandGroup key={group} heading={group === UNGROUPED ? t('未分组') : group}>
                  {entries.map((entry) => item({ kind: 'pool', ref: { kind: 'proxy', id: entry.id } }, `proxy:${entry.id}`, (
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{entry.name}</span>
                      <span className="text-muted-foreground flex gap-2 text-xs">
                        <span className="truncate font-mono">{splitServer(entry.server).address}</span>
                        <EntryStatus entry={entry} />
                      </span>
                    </span>
                  ), [entry.name, entry.server, entry.group ?? '']))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <p className={cn('text-muted-foreground text-xs', missing && 'text-destructive')}>
        {missing ? t('选的代理已不在代理配置里，请重新选择')
          : value.kind === 'direct' ? (pool.loaded && !pool.entries.length ? t('直接连 Chrome 应用商店；要走代理，先在“代理配置”里添加') : t('直接连 Chrome 应用商店'))
            : value.kind === 'config' ? t('和这个配置的浏览器走同一个代理')
              : ref?.kind === 'group' ? t('{count} 个代理，下载时用最近检测可用、延迟最低且连得通的', { count: members.length })
                : proxy ? <span className="flex flex-wrap gap-x-2"><span className="font-mono">{splitServer(proxy.server).scheme}</span><EntryStatus entry={proxy} /></span>
                  : null}
      </p>
    </div>
  )
}
