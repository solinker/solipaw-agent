import { ErrorToast } from '@/hooks/use-error-toast'
import { useMemo, useState, type ReactNode } from 'react'
import { ChevronLeftIcon, ChevronRightIcon, PuzzleIcon, SearchIcon } from 'lucide-react'
import type { FingerprintExtension } from '@solipaw/contracts'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@solipaw/ui/components/input-group'
import { NativeSelect, NativeSelectOption } from '@solipaw/ui/components/native-select'
import { Spinner } from '@solipaw/ui/components/spinner'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'
import { formatBytes } from '../fingerprints/_lib/fingerprint-format'

/** 列表里的一个版本：账号里的（`FingerprintExtensionListItem` 的子集），或这次刚解析、还没上传的（`staged`）。 */
export type LibraryVersion = {
  id: string
  chromeId: string
  name: string
  version: string
  size: number
  icon?: string | undefined
  description?: string | undefined
  staged?: boolean
}
/** Chrome 扩展 ID 相同的各版本一行；`versions` 新的在前，`latest` 是第一个。 */
export type LibraryGroup = { chromeId: string; latest: LibraryVersion; versions: readonly LibraryVersion[] }

/** 每页几行；列表高度按这个固定，翻到最后一页、搜索结果少时分页位置不跳动。 */
const PAGE_SIZE = 8

/**
 * 添加扩展弹窗的“扩展库”页签（docs/fingerprint-extensions.md#添加）：账号扩展库，Chrome 扩展 ID 相同的各版本一行
 * （默认最新，有多个版本时可选旧版本）。页面里搜索（名称、描述、Chrome 扩展 ID）和分页，翻页、搜索不影响已勾选的；
 * 勾选后不重排。这是弹窗里唯一勾选的地方：本地文件、应用商店解析出来的也放进来（标“新”）。
 * 配置里已有同一版本的锁定成“已添加”；有别的版本的显示“已装 x”，勾上后是“替换 x”；名额用完后会新增的行不能勾。
 */
export function ExtensionLibraryPane({ groups, loading, error, current, chosen, full, disabled, onToggle, onRetry }: {
  groups: readonly LibraryGroup[]
  loading: boolean
  error: string
  current: readonly Pick<FingerprintExtension, 'id' | 'chromeId' | 'version'>[]
  /** 勾选的：Chrome 扩展 ID → 版本 id。 */
  chosen: Readonly<Record<string, string>>
  /** 配置的名额用完了：只能勾替换已有扩展的。 */
  full: boolean
  disabled: boolean
  /** 勾上（给出版本 id）或取消（`null`）。 */
  onToggle(chromeId: string, versionId: string | null): void
  onRetry(): void
}) {
  const { t } = useLocale()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  /** 各扩展下拉里选的版本；没选过的用最新版本。 */
  const [picked, setPicked] = useState<Record<string, string>>({})

  const visible = useMemo(() => {
    const words = query.trim().toLowerCase()
    if (!words) return groups
    return groups.filter(({ latest }) => latest.name.toLowerCase().includes(words) || latest.chromeId.includes(words)
      || (latest.description ?? '').toLowerCase().includes(words))
  }, [groups, query])
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const shown = Math.min(page, pages)
  const slice = visible.slice((shown - 1) * PAGE_SIZE, shown * PAGE_SIZE)
  const search = (value: string) => { setQuery(value); setPage(1) }

  const versionOf = (group: LibraryGroup) => {
    const id = chosen[group.chromeId] ?? picked[group.chromeId]
    return group.versions.find((item) => item.id === id) ?? group.latest
  }
  const changeVersion = (group: LibraryGroup, id: string) => {
    setPicked((map) => ({ ...map, [group.chromeId]: id }))
    // 已勾选的跟着换版本；换成配置里已有的那个版本就是不用添加了。
    if (!chosen[group.chromeId]) return
    onToggle(group.chromeId, current.some((entry) => entry.id === id) ? null : id)
  }

  let body: ReactNode
  if (loading && !groups.length) body = <div className="grid h-full place-items-center"><Spinner /></div>
  else if (error && !groups.length) {
    body = (
      <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-sm">
        <ErrorToast message={t(error)} />
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>{t('重试')}</Button>
      </div>
    )
  } else if (!visible.length) {
    body = (
      <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-sm">
        <span>{t('没有匹配的扩展')}</span>
        <Button type="button" size="sm" variant="outline" onClick={() => search('')}>{t('清除搜索')}</Button>
      </div>
    )
  } else {
    body = (
      <ul aria-label={t('扩展库')}>
        {slice.map((group) => {
          const version = versionOf(group)
          const installed = current.find((entry) => entry.chromeId === group.chromeId)
          const item = chosen[group.chromeId]
          const locked = !item && installed?.id === version.id
          const checked = Boolean(item) || locked
          const blocked = !checked && !installed && full
          const off = disabled || locked || blocked
          const toggle = () => !off && onToggle(group.chromeId, item ? null : version.id)
          const state = locked ? <span className="text-muted-foreground">{t('已添加')}</span>
            : item && installed ? <span className="text-warning">{t('替换 {version}', { version: installed.version })}</span>
            : installed ? <span className="text-muted-foreground">{t('已装 {version}', { version: installed.version })}</span>
            : <span className="text-muted-foreground tabular-nums">{formatBytes(version.size)}</span>
          return (
            <li key={group.chromeId} title={blocked ? t('名额已满') : undefined}
              className={cn('grid h-20 grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-x-2 px-2 py-1', off ? 'cursor-default' : 'hover:bg-muted-hover cursor-pointer', blocked && 'opacity-50')}
              onClick={(event) => { if (!(event.target as HTMLElement).closest('select,[role=checkbox]')) toggle() }}>
              <Checkbox aria-label={t('选择 {name}', { name: group.latest.name })} checked={checked} disabled={off} onCheckedChange={toggle} />
              <span className="bg-muted-hover grid size-8 place-items-center rounded-md">
                {group.latest.icon ? <img src={group.latest.icon} alt="" className="size-5" />
                  : <PuzzleIcon className="text-muted-foreground size-4" aria-hidden />}
              </span>
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-sm" title={group.latest.name}><Highlight text={group.latest.name} query={query} /></span>
                  {version.staged ? <Badge variant="secondary" className="shrink-0">{t('新')}</Badge> : null}
                </div>
                <div className="text-muted-foreground truncate text-xs" title={group.latest.description}>
                  <span className="font-mono"><Highlight text={group.chromeId} query={query} /></span>
                  {group.latest.description ? <> · <Highlight text={group.latest.description} query={query} /></> : null}
                </div>
              </div>
              <div className="col-span-2 col-start-2 flex min-w-0 items-center justify-between gap-2">
                <span className="truncate text-xs">{state}</span>
                {group.versions.length > 1 ? (
                  <NativeSelect size="sm" className="max-w-32 shrink-0 font-mono text-xs" aria-label={t('{name} 的版本', { name: group.latest.name })}
                    value={version.id} disabled={disabled} onChange={(event) => changeVersion(group, event.target.value)}>
                    {group.versions.map((entry, index) => (
                      <NativeSelectOption key={entry.id} value={entry.id}>
                        {entry.staged ? t('{version}（新）', { version: entry.version })
                          : index && !group.versions[index - 1]?.staged ? entry.version : t('{version}（最新）', { version: entry.version })}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                ) : <span className="text-muted-foreground max-w-32 shrink-0 truncate font-mono text-xs" title={version.version}>{version.version}</span>}
              </div>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <div className="min-w-0 space-y-2">
      <InputGroup>
        <InputGroupAddon><SearchIcon aria-hidden="true" /></InputGroupAddon>
        <InputGroupInput type="search" aria-label={t('搜索扩展')} placeholder={t('搜索名称或扩展 ID')} value={query}
          onChange={(event) => search(event.target.value)} />
      </InputGroup>
      <div className="overflow-hidden rounded-lg border">
        <div className="min-h-20" style={{ height: `${Math.min(groups.length, PAGE_SIZE) * 5}rem` }}>{body}</div>
        {visible.length ? (
          <div className="text-muted-foreground flex flex-wrap items-center justify-between border-t py-1 pr-1 pl-3 text-xs">
            <span className="tabular-nums">
              {t('第 {from}–{to} 个，共 {total} 个', {
                from: (shown - 1) * PAGE_SIZE + 1, to: Math.min(shown * PAGE_SIZE, visible.length), total: visible.length,
              })}
            </span>
            <Pager page={shown} pages={pages} onPage={setPage} />
          </div>
        ) : null}
      </div>
    </div>
  )
}

function Pager({ page, pages, onPage }: { page: number; pages: number; onPage(page: number): void }) {
  const { t } = useLocale()
  if (pages <= 1) return null
  // 首尾页、当前页和左右各一页，中间省略。
  const items: (number | 'gap')[] = []
  for (let index = 1; index <= pages; index += 1) {
    if (index === 1 || index === pages || Math.abs(index - page) <= 1) items.push(index)
    else if (items.at(-1) !== 'gap') items.push('gap')
  }
  return (
    <nav className="flex flex-wrap items-center gap-0.5" aria-label={t('分页')}>
      <Button type="button" size="icon-sm" variant="ghost" aria-label={t('上一页')} disabled={page <= 1} onClick={() => onPage(page - 1)}>
        <ChevronLeftIcon />
      </Button>
      {items.map((item, index) => item === 'gap'
        ? <span key={`gap-${index}`} className="w-6 text-center">…</span>
        : (
          <Button key={item} type="button" size="icon-sm" variant={item === page ? 'secondary' : 'ghost'} className="tabular-nums"
            aria-current={item === page ? 'page' : undefined} onClick={() => onPage(item)}>
            {item}
          </Button>
        ))}
      <Button type="button" size="icon-sm" variant="ghost" aria-label={t('下一页')} disabled={page >= pages} onClick={() => onPage(page + 1)}>
        <ChevronRightIcon />
      </Button>
    </nav>
  )
}

/** 搜索词命中的部分高亮（不分大小写，只标第一处）。 */
function Highlight({ text, query }: { text: string; query: string }) {
  const words = query.trim().toLowerCase()
  const at = words ? text.toLowerCase().indexOf(words) : -1
  if (at < 0) return <>{text}</>
  return <>{text.slice(0, at)}<mark className="bg-ring/30 rounded-sm text-inherit">{text.slice(at, at + words.length)}</mark>{text.slice(at + words.length)}</>
}
