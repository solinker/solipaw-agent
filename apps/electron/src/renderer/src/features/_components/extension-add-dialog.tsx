import { useAccount } from '@/providers/account-provider'
import { useCallback, useEffect, useMemo, useState, type DragEvent, type FormEvent } from 'react'
import { ExternalLinkIcon, FilePlusIcon, FolderPlusIcon, UploadIcon } from 'lucide-react'
import type { ExtensionDownloadProxy, StagedExtension } from '@solipaw/api/desktop'
import { MAX_FINGERPRINT_EXTENSIONS, type FingerprintExtension } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@solipaw/ui/components/tabs'
import { toast } from '@solipaw/ui/components/toast'
import { cn } from '@solipaw/ui/lib/utils'
import { PrimaryPanel, SecondaryPanel } from '@/components/secondary-panel'
import { useLocale } from '@/i18n/locale-provider'
import { useCore, useDesktop } from '@/providers/desktop-provider'
import { useWorkspace } from '@/providers/desktop-provider'
import { groupExtensions } from '../extensions/_lib/extension-groups'
import { errorToast } from '@/hooks/use-error-toast'
import {
  DownloadProxyPicker, downloadProxyOf, storeDownloadRoute, storedDownloadRoute, type DownloadRoute,
} from './extension-download-proxy'
import { ExtensionLibraryPane, type LibraryGroup, type LibraryVersion } from './extension-library-pane'

/** 配置编辑器里这个配置的代理：下载用的形状和给用户看的一句说明。 */
export type ConfigDownloadProxy = { proxy: ExtensionDownloadProxy; label: string }

const SOURCE_LABELS: Record<StagedExtension['source'], string> = { crx: '.crx', zip: '.zip', folder: '文件夹', store: '应用商店' }
/** 扩展来源的短标签（扩展详情）。 */
export const extensionSourceLabel = (source: StagedExtension['source']) => SOURCE_LABELS[source]

const WEB_STORE_URL = 'https://chromewebstore.google.com/category/extensions'

const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback)
const baseName = (file: string) => file.split(/[\\/]/).filter(Boolean).pop() ?? file

/**
 * 添加扩展（docs/fingerprint-extensions.md#添加）。没有单独的“待添加”列表：
 *
 * - `library`（配置编辑器）：三个页签——扩展库（`ExtensionLibraryPane`，账号扩展库）、本地文件、Chrome 应用商店。
 *   勾选只在“扩展库”里：本地文件和应用商店解析出来的（core 放进本机扩展库，还没上传）放进这个列表最上面、标“新”、自动勾上，
 *   并切到这个页签；和库里某个版本是同一份内容的就勾那个版本。确认时新的先上传（`commitExtensions`），库里的直接引用。
 *   同一个 Chrome 扩展 ID 只勾一个版本；按配置上限算名额（替换不占），名额用完后新解析的不自动勾。
 * - 扩展中心（不传 `library`）：只有本地文件、应用商店两个页签，选了就解析并上传到账号（交给 `onAdded`），全部成功就关闭。
 *
 * 解析中在虚线框或按钮上显示；解析、上传失败的用提示报（带文件名）。取消的只留在本机缓存。
 * `current` 是配置里已有的（扩展中心传账号里的各版本）。
 */
export function ExtensionAddDialog({ current, library = false, configProxy, onAdded, onClose }: {
  current: readonly Pick<FingerprintExtension, 'id' | 'chromeId' | 'version'>[]
  library?: boolean
  /** 配置编辑器里这个配置的代理（有代理时默认走它）。 */
  configProxy?: ConfigDownloadProxy | undefined
  onAdded(added: FingerprintExtension[]): void
  onClose(): void
}) {
  const workspace = useWorkspace()
  const local = useAccount().location === 'local'
  const { t } = useLocale()
  const { bridge } = useDesktop()
  const { client } = useCore()
  const [tab, setTab] = useState<'installed' | 'local' | 'store'>(library ? 'installed' : 'local')
  const [shelf, setShelf] = useState<{ groups: LibraryGroup[]; loading: boolean; error: string }>({ groups: [], loading: library, error: '' })
  /** 这次解析出来的（新解析的在前）；账号里已有同一份内容的显示成库里那一条。 */
  const [staged, setStaged] = useState<StagedExtension[]>([])
  /** 勾选的：Chrome 扩展 ID → 版本 id。 */
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [parsing, setParsing] = useState(0)
  const [url, setUrl] = useState('')
  const [dragging, setDragging] = useState(false)
  const [committing, setCommitting] = useState(false)
  /** 从应用商店下载走哪条路：配置有代理时默认走它，否则用这台电脑上次选的。 */
  const [route, setRoute] = useState<DownloadRoute>(() => (configProxy ? { kind: 'config' } : storedDownloadRoute()))

  const loadShelf = useCallback(async () => {
    setShelf((state) => ({ ...state, loading: true }))
    try {
      const groups = groupExtensions(await workspace.fingerprintExtensions.list(), [])
      setShelf({ groups, loading: false, error: '' })
      // 库是空的：先到本地文件。
      if (!groups.length) setTab((value) => (value === 'installed' ? 'local' : value))
    } catch (cause) {
      setShelf((state) => ({ ...state, loading: false, error: message(cause, '服务器暂时不可用') }))
    }
  }, [])
  useEffect(() => {
    if (library) void loadShelf()
  }, [library, loadShelf])

  // 新解析的并进库：同一个扩展的放进那一组当最新版本，没有的作为新的一组放在最上面。
  const groups = useMemo((): LibraryGroup[] => {
    const known = new Set(shelf.groups.flatMap((group) => group.versions.map((item) => item.id)))
    const fresh = staged.filter((item) => !known.has(item.id)).map((item): LibraryVersion => ({ ...item, staged: true }))
    const merged = shelf.groups.map((group) => {
      const extra = fresh.filter((item) => item.chromeId === group.chromeId)
      return extra.length ? { chromeId: group.chromeId, latest: extra[0]!, versions: [...extra, ...group.versions] } : group
    })
    const added = new Map<string, LibraryVersion[]>()
    for (const item of fresh) {
      if (shelf.groups.some((group) => group.chromeId === item.chromeId)) continue
      added.set(item.chromeId, [...(added.get(item.chromeId) ?? []), item])
    }
    return [...[...added.entries()].map(([chromeId, versions]) => ({ chromeId, latest: versions[0]!, versions })), ...merged]
  }, [shelf.groups, staged])
  const showShelf = library && (shelf.loading || Boolean(shelf.error) || groups.length > 0)

  const isNew = (chromeId: string) => !current.some((entry) => entry.chromeId === chromeId)
  /** 配置还能装几个：替换已有扩展（同一个 Chrome 扩展 ID）的不占名额。 */
  const left = MAX_FINGERPRINT_EXTENSIONS - current.length - Object.keys(chosen).filter(isNew).length
  const toggle = (chromeId: string, versionId: string | null) => setChosen((map) => {
    const rest = Object.fromEntries(Object.entries(map).filter(([key]) => key !== chromeId))
    return versionId ? { ...rest, [chromeId]: versionId } : rest
  })

  /** 解析出一个（配置编辑器）：放进列表、勾上（名额够或是替换时；配置里已有同一版本的不用勾）。 */
  const take = (item: StagedExtension) => {
    setStaged((list) => (list.some((entry) => entry.id === item.id) ? list : [item, ...list]))
    setTab('installed')
    if (current.some((entry) => entry.id === item.id)) return
    setChosen((map) => {
      const used = Object.keys(map).filter((chromeId) => chromeId !== item.chromeId && isNew(chromeId)).length
      if (isNew(item.chromeId) && current.length + used >= MAX_FINGERPRINT_EXTENSIONS) return map
      return { ...map, [item.chromeId]: item.id }
    })
  }
  /** 扩展中心：解析完的直接上传。 */
  const upload = async (items: readonly StagedExtension[]) => {
    if (!client || !items.length) return
    setCommitting(true)
    try {
      const { added, failed } = await client.browsers.commitExtensions({ ids: items.map((item) => item.id) })
      if (added.length) onAdded(added)
      for (const failure of failed) {
        const name = items.find((item) => item.id === failure.id)?.name ?? failure.id
        toast.add({ ...errorToast, title: t(local ? '保存 {name} 失败' : '上传 {name} 失败', { name }), description: t(failure.message) })
      }
      return !failed.length
    } catch (cause) {
      toast.add({ ...errorToast, title: t('添加扩展失败'), description: t(message(cause, '添加扩展失败')) })
    } finally {
      setCommitting(false)
    }
  }

  const stagePaths = async (paths: readonly string[], close: () => void) => {
    if (!client || !paths.length) return
    const list = paths.slice(0, MAX_FINGERPRINT_EXTENSIONS)
    setParsing((count) => count + list.length)
    const done: StagedExtension[] = []
    // 逐个解析：一个一个出结果，坏的不拖累别的。
    for (const path of list) {
      const fail = (reason: string) =>
        toast.add({ ...errorToast, title: t('读取 {name} 失败', { name: baseName(path) }), description: t(reason) })
      try {
        const { staged: items, failed } = await client.browsers.stageExtensions({ paths: [path] })
        if (!items[0]) fail(failed[0]?.message ?? '读取扩展失败')
        else {
          done.push(items[0])
          if (library) take(items[0])
        }
      } catch (cause) {
        fail(message(cause, '读取扩展失败'))
      } finally {
        setParsing((count) => count - 1)
      }
    }
    if (!library && await upload(done) && done.length === list.length) close()
  }
  const pick = async (kind: 'files' | 'folders', close: () => void) => {
    if (!bridge?.pickPaths) return
    const paths = await bridge.pickPaths(kind === 'files' ? { kind, filters: [{ name: t('Chrome 扩展'), extensions: ['crx', 'zip'] }] } : { kind })
    await stagePaths(paths, close)
  }
  const drop = (event: DragEvent, close: () => void) => {
    event.preventDefault()
    setDragging(false)
    if (!bridge?.pathForFile || busy) return
    const paths = [...event.dataTransfer.files].map((file) => bridge.pathForFile!(file)).filter(Boolean)
    void stagePaths(paths, close)
  }
  const download = async (event: FormEvent, close: () => void) => {
    event.preventDefault()
    const text = url.trim()
    if (!client || !text || busy) return
    setParsing((count) => count + 1)
    const proxy = downloadProxyOf(route, configProxy?.proxy)
    try {
      const item = await client.browsers.stageWebStoreExtension({ url: text, ...(proxy && { proxy }) })
      if (library) {
        setUrl('')
        take(item)
      } else if (await upload([item])) close()
    } catch (cause) {
      toast.add({ ...errorToast, title: t('下载扩展失败'), description: t(message(cause, '下载扩展失败')) })
    } finally {
      setParsing((count) => count - 1)
    }
  }

  // 要添加的：勾选里配置还没有的版本。
  const picks = Object.entries(chosen).flatMap(([chromeId, id]) => {
    const version = groups.find((group) => group.chromeId === chromeId)?.versions.find((item) => item.id === id)
    return version && !current.some((entry) => entry.id === id) ? [version] : []
  })
  const confirm = async (close: () => void) => {
    if (!picks.length) return
    const uploads = picks.filter((item) => item.staged)
    if (uploads.length && !client) return
    setCommitting(true)
    try {
      // 库里的已经在账号里，直接引用；新解析的先上传。
      const { added, failed } = uploads.length && client
        ? await client.browsers.commitExtensions({ ids: uploads.map((item) => item.id) })
        : { added: [], failed: [] }
      const result = picks.flatMap((item): FingerprintExtension[] => (item.staged
        ? added.filter((entry) => entry.id === item.id)
        : [{ id: item.id, chromeId: item.chromeId, name: item.name, version: item.version }]))
      if (result.length) onAdded(result)
      if (!failed.length) return close()
      // 上传失败的留着勾选（可以重试），已经加进配置的取消勾选。
      for (const failure of failed) {
        const name = uploads.find((item) => item.id === failure.id)?.name ?? failure.id
        toast.add({ ...errorToast, title: t(local ? '保存 {name} 失败' : '上传 {name} 失败', { name }), description: t(failure.message) })
      }
      setChosen((map) => Object.fromEntries(Object.entries(map).filter(([, id]) => failed.some((item) => item.id === id))))
    } catch (cause) {
      toast.add({ ...errorToast, title: t('添加扩展失败'), description: t(message(cause, '添加扩展失败')) })
    } finally {
      setCommitting(false)
    }
  }

  const canPick = Boolean(client && bridge?.pickPaths)
  const busy = committing || parsing > 0
  const tabClass = 'h-auto min-h-7 flex-auto text-xs wrap-normal whitespace-normal'
  const tabs = ({ close }: { close(): void }) => (
    <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)} className="min-h-0 min-w-0 gap-3">
      <TabsList className="w-full group-data-horizontal/tabs:h-auto">
        {showShelf ? <TabsTrigger className={tabClass} value="installed">{t('扩展库')}</TabsTrigger> : null}
        <TabsTrigger className={tabClass} value="local">{t('本地文件')}</TabsTrigger>
        <TabsTrigger className={tabClass} value="store">{t('Chrome 应用商店')}</TabsTrigger>
      </TabsList>
      {showShelf ? (
        <TabsContent value="installed" className="min-w-0">
          <ExtensionLibraryPane groups={groups} loading={shelf.loading} error={shelf.error} current={current} chosen={chosen}
            full={left <= 0} disabled={committing} onToggle={toggle} onRetry={() => void loadShelf()} />
        </TabsContent>
      ) : null}
      <TabsContent value="local">
        <div
          data-dragging={dragging || undefined}
          className="data-dragging:border-ring data-dragging:bg-ring/5 flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-6 text-center transition-colors"
          onDragEnter={(event) => { event.preventDefault(); if (bridge?.pathForFile) setDragging(true) }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
          onDrop={(event) => drop(event, close)}
        >
          {busy ? <Spinner className="size-6" /> : <UploadIcon className="text-muted-foreground size-6" aria-hidden />}
          <p className="text-muted-foreground text-sm">
            {parsing ? t('正在读取 {count} 个扩展', { count: parsing }) : t(canPick ? '拖入 .crx、.zip 或扩展文件夹' : '请更新客户端')}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" size="sm" variant="outline" disabled={!canPick || busy} onClick={() => void pick('files', close)}>
              <FilePlusIcon />{t('选择文件')}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={!canPick || busy} onClick={() => void pick('folders', close)}>
              <FolderPlusIcon />{t('选择文件夹')}
            </Button>
          </div>
        </div>
      </TabsContent>
      <TabsContent value="store" className="space-y-2">
        <form className="flex gap-2" onSubmit={(event) => void download(event, close)}>
          <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder={t('粘贴扩展页面链接或扩展 ID')}
            aria-label={t('扩展页面链接或扩展 ID')} disabled={!client || busy} />
          <Button type="submit" variant="outline" disabled={!client || busy || !url.trim()}>
            {parsing ? <Spinner /> : null}{t(library ? '解析' : '添加')}
          </Button>
        </form>
        <div className={cn('grid gap-x-3 gap-y-1 pt-1', !library && 'sm:grid-cols-[auto_minmax(0,1fr)] sm:items-start')}>
          <span className="text-muted-foreground pt-1.5 text-xs">{t('下载代理')}</span>
          <DownloadProxyPicker value={route} configLabel={configProxy?.label} disabled={busy}
            onChange={(next) => {
              setRoute(next)
              storeDownloadRoute(next)
            }} />
        </div>
        <a href={WEB_STORE_URL} target="_blank" rel="noreferrer" className="text-link hover:text-link-hover inline-flex items-center gap-1 text-xs">
          {t('打开 Chrome 应用商店')}<ExternalLinkIcon className="size-3" aria-hidden />
        </a>
      </TabsContent>
    </Tabs>
  )

  const Panel = library ? SecondaryPanel : PrimaryPanel
  return (
    <Panel
      title={t('添加扩展')}
      dirty={Boolean(picks.length || url)}
      locked={busy}
      onClose={onClose}
      footer={library && (({ close, requestClose }) => (
        <>
          <span className={cn('text-muted-foreground mr-auto self-center text-xs', left <= 0 && 'text-warning')}>
            {left > 0 ? t('还能添加 {count} 个', { count: left }) : t('名额已满，只能替换已有扩展')}
          </span>
          <Button type="button" variant="ghost" disabled={busy} onClick={requestClose}>{t('取消')}</Button>
          <Button type="button" disabled={busy || !picks.length} onClick={() => void confirm(close)}>
            {committing ? <Spinner /> : null}
            {picks.length ? t('添加 {count} 个', { count: picks.length }) : t('添加')}
          </Button>
        </>
      ))}
    >
      {tabs}
    </Panel>
  )
}
