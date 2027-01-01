import { useEffect, useRef, useState } from 'react'
import { KeyRound, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { protocolNames, protocolEndpoint } from '@solipaw/contracts/ai-catalog'
import type { ModelCatalog, ModelProvider } from '@solipaw/api/desktop'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@solipaw/ui/components/alert-dialog'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Card, CardContent } from '@solipaw/ui/components/card'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@solipaw/ui/components/select'
import { toast } from '@solipaw/ui/components/toast'
import { QueryView } from '@/components/page-layout'
import { useFormErrorToast } from '@/hooks/use-error-toast'
import { useLocale } from '@/i18n/locale-provider'
import { useCore, useCoreQuery } from '@/providers/desktop-provider'
import { presetForProvider, type ProviderPreset } from '../lib/provider-presets'
import { ProviderDirectory } from './provider-directory'
import { ProviderLogo } from './provider-logo'
import { ProviderDialog } from './provider-dialog'
import { SettingsPageHeader } from './settings-page-header'
import { SettingsRow } from './settings-row'

export function ModelSettings() {
  const { t } = useLocale()
  const { client, generation } = useCore()
  const query = useCoreQuery(core => core.models.list())
  const directory = useCoreQuery(core => core.models.directory())
  const { mutate } = directory
  const presets = directory.data?.catalog.providers ?? []
  const byProvider = new Map(query.data?.providers.map(provider => [provider.id, presetForProvider(presets, provider)]))
  const officialURL = (provider: ModelProvider) => protocolEndpoint(byProvider.get(provider.id)?.baseURL ?? provider.baseURL, provider.protocol ?? 'openai-chat')
  const [refreshing, setRefreshing] = useState(false)
  const report = useFormErrorToast()
  useEffect(() => {
    if (!client || directory.status !== 'ready') return
    let active = true
    void client.models.refreshDirectory({ force: false }).then(state => {
      if (active) mutate(() => state)
    }).catch(() => {})
    return () => { active = false }
  }, [client, generation, directory.status, mutate])

  async function refresh() {
    setRefreshing(true)
    try {
      const state = await client.models.refreshDirectory({ force: true })
      mutate(() => state)
      const message = {
        ready: '目录已更新至版本 {revision}。', offline: '暂时无法联网，继续使用本机目录。',
        invalid: '目录校验失败，已保留原版本。', unconfigured: '当前客户端未配置目录公钥，正在使用内置目录。',
      }[state.status]
      toast.add({ title: t(message, { revision: state.catalog.revision }), type: state.status === 'ready' ? 'success' : 'error' })
    } catch { report('操作失败，请重试。') }
    finally { setRefreshing(false) }
  }
  const top = useRef<HTMLElement>(null)
  const [editor, setEditor] = useState<{ provider?: ModelProvider; preset?: ProviderPreset } | null>(null)
  const [deleting, setDeleting] = useState<ModelProvider>()
  const [busy, setBusy] = useState(false)

  function update(catalog: ModelCatalog) {
    query.mutate(() => catalog)
    if (editor) top.current?.scrollIntoView({ block: 'start' })
    setEditor(null)
    setDeleting(undefined)
    toast.add({ title: t('设置已保存。'), type: 'success' })
  }

  async function apply(operation: () => Promise<ModelCatalog>) {
    if (busy) return
    setBusy(true)
    report('')
    try {
      update(await operation())
    } catch (cause) {
      report(cause instanceof Error ? cause.message : '操作失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section ref={top} className="scroll-mt-1 space-y-6" aria-labelledby="settings-heading">
      <SettingsPageHeader
        title={t('模型服务')}
        description={t('配置和密钥保存在本机，对话直接发送给所选服务商。')}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" data-testid="refresh-directory" disabled={refreshing || !directory.data}
              title={t('目录版本 {revision}', { revision: directory.data?.catalog.revision ?? 1 })} onClick={() => void refresh()}>
              <RefreshCw aria-hidden className={refreshing ? 'animate-spin' : undefined} />{t('刷新目录')}
            </Button>
            <Button data-testid="add-provider" onClick={() => setEditor({})} disabled={busy || !query.data}>
              <Plus aria-hidden />{t('自定义服务商')}
            </Button>
          </div>
        }
      />
      <QueryView query={query}>
        {catalog => {
          const { providers, defaultModel, scope } = catalog
          const choices = providers.flatMap(provider => provider.models.map(modelId => ({
            providerId: provider.id, modelId, label: provider.name + ' · ' + modelId,
          })))
          const selected = choices.findIndex(item =>
            item.providerId === defaultModel?.providerId && item.modelId === defaultModel.modelId)
          return (
            <>
              {!catalog.secretsAvailable && (
                <p role="status" className="text-warning text-sm">{t('本机加密不可用，无法使用 API Key。')}</p>
              )}
              {providers.length > 0 && (
                <section className="space-y-4 border-b pb-6" aria-label={t('已配置的服务商')}>
                  <SettingsRow id="default-model" label={t('默认模型')} description={t('新对话优先使用此模型。')}>
                    <Select<number> value={selected} disabled={busy} onValueChange={index => {
                      if (index === null || index === selected) return
                      const choice = choices[index]
                      if (choice) void apply(() => client.models.setDefault({ scope, providerId: choice.providerId, modelId: choice.modelId }))
                    }}>
                      <SelectTrigger id="default-model" className="w-full min-w-0 sm:w-80 sm:max-w-1/2">
                        <span className="truncate">{choices[selected]?.label ?? t('未设置')}</span>
                      </SelectTrigger>
                      <SelectContent alignItemWithTrigger={false}>
                        {choices.map(({ label }, index) => (
                          <SelectItem key={index} value={index} className="*:min-w-0">
                            <span className="truncate" title={label}>{label}</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </SettingsRow>
                  <Card className="gap-0 divide-y py-0">
                    {providers.map(provider => (
                      <CardContent key={provider.id} className="flex flex-wrap items-center gap-4 px-4 py-3.5">
                        <ProviderLogo preset={byProvider.get(provider.id)} />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="font-medium wrap-anywhere">{provider.name}</h2>
                            {officialURL(provider) !== provider.baseURL &&
                              <Badge variant="outline" className="text-warning">{t('有新地址')}</Badge>}
                            {provider.hasKey && <Badge variant="secondary"><KeyRound aria-hidden />{t(provider.authorized ? '已授权' : '已保存密钥')}</Badge>}
                          </div>
                          <p className="text-muted-foreground truncate text-xs" title={provider.baseURL}>{protocolNames[provider.protocol ?? 'openai-chat']} · {provider.baseURL}</p>
                          <div className="flex flex-wrap gap-1.5">
                            {provider.models.slice(0, 3).map(model => (
                              <Badge key={model} variant="outline" className="max-w-full">
                                <span className="truncate" title={model}>{model}</span>
                              </Badge>
                            ))}
                            {provider.models.length > 3 && <Badge variant="secondary">+{provider.models.length - 3}</Badge>}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button variant="outline" size="sm" disabled={busy} data-testid="edit-provider" onClick={() => setEditor({ provider, preset: byProvider.get(provider.id) })}>
                            <Pencil aria-hidden />{t('编辑')}
                          </Button>
                          <Button variant="ghost" size="icon-sm" disabled={busy} data-testid="delete-provider"
                            aria-label={t('删除服务商 {name}', { name: provider.name })} onClick={() => setDeleting(provider)}>
                            <Trash2 aria-hidden />
                          </Button>
                        </div>
                      </CardContent>
                    ))}
                  </Card>
                </section>
              )}
              <QueryView query={directory}>
                {() => <ProviderDirectory presets={presets} configured={new Set(providers.map(provider => officialURL(provider) === provider.baseURL
                  ? byProvider.get(provider.id)?.baseURL ?? provider.baseURL : provider.baseURL))}
                  disabled={busy} onAdd={preset => setEditor({ preset })} />}
              </QueryView>
              {editor && (
                <ProviderDialog catalog={catalog} {...editor} onClose={() => setEditor(null)} onSaved={update} />
              )}
              <AlertDialog open={!!deleting} onOpenChange={open => { if (!open && !busy) setDeleting(undefined) }}>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t('删除模型服务商？')}</AlertDialogTitle>
                    <AlertDialogDescription className="wrap-anywhere">
                      {t('将从本机移除“{name}”的密钥和模型配置。已有对话记录将保留。', { name: deleting?.name ?? '' })}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={busy}>{t('取消')}</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" disabled={busy} data-testid="confirm-delete-provider"
                      onClick={() => deleting && void apply(() => client.models.remove({ scope, id: deleting.id }))}>
                      {t('删除')}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          )
        }}
      </QueryView>
    </section>
  )
}
