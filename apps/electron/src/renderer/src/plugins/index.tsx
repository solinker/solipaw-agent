import { useState } from 'react'
import { Blocks, Search, SearchX } from 'lucide-react'
import type { PluginCommand, PluginEntry } from '@solipaw/api/desktop'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Card } from '@solipaw/ui/components/card'
import { Input } from '@solipaw/ui/components/input'
import { Switch } from '@solipaw/ui/components/switch'
import { Placeholder, QueryView } from '@/components/page-layout'
import { useCore, useCoreQuery } from '@/providers/desktop-provider'
import { useFormErrorToast } from '@/hooks/use-error-toast'
import { PluginDetails } from './details'
import { labels, usePluginText } from './text'

export function PluginsPanel() {
  const { client } = useCore()
  const query = useCoreQuery(core => core.plugins.list())
  const t = usePluginText()
  const report = useFormErrorToast()
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [enabledOnly, setEnabledOnly] = useState(false)
  const [dialog, setDialog] = useState<{ modal: PluginEntry; scope: string; revision: number }>()

  function setModal(modal?: PluginEntry) {
    if (!modal || !query.data) return setDialog(undefined)
    const { scope, revision } = query.data
    setDialog({ modal, scope, revision })
  }

  async function submit(command: PluginCommand) {
    if (busy || !query.data) return
    const { scope, revision } = query.data
    setBusy(true)
    report('')
    try {
      const result = await client.plugins.change({ scope, revision, command })
      query.mutate(() => result)
      setModal(undefined)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : ''
      report(t(message || '操作失败，请刷新后重试。'))
      if (message.includes('已更新') || message.includes('已切换')) {
        setModal(undefined)
        query.refresh()
      }
    } finally { setBusy(false) }
  }

  const matches = (entry: PluginEntry) => {
    const info = labels(entry, t)
    const { manifest } = entry
    const tokens = [manifest.name, info.name, info.description, manifest.author, manifest.id, info.source]
    return (!enabledOnly || entry.enabled) && tokens.join(' ').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  }

  return (
    <section aria-label={t('本机插件目录')} className="space-y-4">
      <QueryView query={query}>
        {catalog => {
          const modal = dialog?.scope === catalog.scope && dialog.revision === catalog.revision ? dialog.modal : undefined
          const entries = catalog.entries.filter(matches)
          return <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-40 flex-1">
                <Search aria-hidden className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
                <Input type="search" className="pl-8" aria-label={t('搜索插件名称、功能或作者')} placeholder={t('搜索插件名称、功能或作者')}
                  value={search} onChange={event => setSearch(event.target.value)} />
              </div>
              <Button variant={enabledOnly ? 'secondary' : 'outline'} aria-pressed={enabledOnly} onClick={() => setEnabledOnly(!enabledOnly)}>
                {t('仅看已启用')} <span className="text-muted-foreground">{catalog.entries.filter(entry => entry.enabled).length}</span>
              </Button>
            </div>
            <p className="text-muted-foreground text-sm">{t('助手可按需使用已启用的工具。插件设置和权限按工作空间保存在本机。')}</p>
            {entries.length ? (
              <Card className="gap-0 divide-y py-0">
                {entries.map(entry => {
                  const { manifest, enabled } = entry
                  const { id } = manifest
                  const { name, description, source } = labels(entry, t)
                  return (
                    <article key={id} data-testid={'plugin-' + id} className="flex flex-wrap items-center gap-3 p-4">
                      <div className="bg-muted text-foreground flex size-10 shrink-0 items-center justify-center rounded-xl self-start">
                        <Blocks aria-hidden className="size-5" />
                      </div>
                      <div className="min-w-40 flex-1 space-y-1.5 wrap-anywhere">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-medium">{name}</h3>
                          <Badge variant="secondary">{source}</Badge>
                        </div>
                        <p className="text-muted-foreground line-clamp-2 text-sm">{description}</p>
                        <p className="text-muted-foreground text-xs">
                          {manifest.author} · v{manifest.version}
                        </p>
                      </div>
                      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                        <label className="text-muted-foreground flex items-center gap-2 text-xs">
                          <Switch checked={enabled} disabled={busy} aria-label={t(enabled ? '停用' : '启用') + ' ' + name}
                            onCheckedChange={value => void submit({ action: 'toggle', id, enabled: value })} />
                          {t(enabled ? '已启用' : '已停用')}
                        </label>
                        {manifest.capabilities.length > 0 && (
                          <Button variant="outline" size="sm" disabled={busy} onClick={() => setModal(entry)}>
                            {t('管理权限')}
                          </Button>
                        )}
                      </div>
                    </article>
                  )
                })}
              </Card>
            ) : <Placeholder icon={<SearchX />} title={t('没有匹配的插件')} description="">
              <Button variant="outline" onClick={() => { setSearch(''); setEnabledOnly(false) }}>{t('清除筛选')}</Button>
            </Placeholder>}
            {modal && <PluginDetails entry={modal} busy={busy} close={() => setModal(undefined)}
              submit={command => void submit(command)} />}
          </>
        }}
      </QueryView>
    </section>
  )
}
