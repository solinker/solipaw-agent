import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  AssistantRuntimeProvider, ComposerPrimitive, ThreadPrimitive, useAui, useAuiState, useExternalStoreRuntime,
} from '@assistant-ui/react'
import { ArrowDown, ArrowUp, Folder, ScanEye, Save, Square, Workflow } from 'lucide-react'
import { Button, buttonVariants } from '@solipaw/ui/components/button'
import { InputGroup, InputGroupAddon } from '@solipaw/ui/components/input-group'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@solipaw/ui/components/select'
import type { FingerprintOption } from '@solipaw/contracts'
import { toast } from '@solipaw/ui/components/toast'
import { cn } from '@solipaw/ui/lib/utils'
import { browserPluginId, dataPluginId, filePluginId, modelSelectionSchema, chatBrowserKey, type DataAccess, type ChatDraft, type ChatHistory, type ModelCatalog, type ModelSelection } from '@solipaw/api/desktop'
import { ThemeBackdrop } from '@/components/theme-atmosphere'
import { useLocale } from '@/i18n/locale-provider'
import { useCore, useCoreQuery } from '@/providers/desktop-provider'
import { convertMessage, Messages } from './messages'
import { BrowserPicker, useBrowserChoices } from './browser-picker'
import { DataPicker } from './data-picker'
import { FilePicker } from './file-picker'
import { BrowserProgressPanel } from './browser-progress'
import type { ModelCapabilities } from './model-capabilities'
import { ModelPicker } from './model-picker'
import { useChats } from './provider'
import { useChatRuns } from './runs'

type Props = { initialGroupId?: string; draft?: ChatDraft; history: ChatHistory; catalog: ModelCatalog }
type Fields = Pick<ChatDraft, 'profileId' | 'browserTarget' | 'groupId'>
const sendClass = buttonVariants({ size: 'icon-sm', className: 'size-8 rounded-full' })

function ConversationComposer({ fields, onFields, catalog, capabilities, selection, onSelect, draft, locked, hasHistory,
  profiles, choices, dataPicker, filePicker }: {
  filePicker?: ReactNode
  dataPicker?: ReactNode
  capabilities: ModelCapabilities
  choices: ReturnType<typeof useBrowserChoices>
  profiles: ReturnType<typeof useCoreQuery<FingerprintOption[]>>
  fields: Fields
  onFields(next: Fields): void
  catalog: ModelCatalog
  selection: ModelSelection | null
  onSelect(next: ModelSelection): void
  draft?: ChatDraft
  locked: boolean
  hasHistory: boolean
}) {
  const { t } = useLocale()
  const navigate = useNavigate()
  const location = useLocation()
  const { groups, change } = useChats()
  const aui = useAui()
  const empty = useAuiState(s => !s.composer.text.trim())
  const running = useAuiState(s => s.thread.isRunning)
  const group = groups.find(item => item.id === fields.groupId)
  const saveLabel = t(draft ? '保存更改' : '保存对话草稿')

  async function save(settings = false) {
    if (locked) return
    const message = aui.composer.getState().text.trim()
    let id = draft?.id
    if (message) {
      const saved = await change({ action: 'saveDraft', ...fields, ...(id && { id }), message })
      if (!saved) return
      id = saved
    }
    if (settings) {
      const returnTo = id ? '/chat/' + id : location.pathname + location.search
      navigate('/settings/models', { state: { returnTo } })
    } else if (id && !draft) navigate('/chat/' + id, { replace: true })
    else if (message) toast.add({ type: 'success', title: t('对话已保存在本机。') })
  }

  return (
    <ComposerPrimitive.Root onSubmit={event => {
      if (!selection) {
        event.preventDefault()
        if (!empty) void save()
      }
    }} className="border-border/80 bg-muted/70 dark:bg-card/90 rounded-[20px] border p-1.5 shadow-[0_1px_2px_rgba(20,20,19,0.03),0_14px_34px_-18px_var(--composer-shadow)] backdrop-blur-xl">
      <div className="flex min-w-0 flex-wrap items-center gap-1 px-1.5 pt-0.5 pb-1.5">
        <Select<string> value={group?.id ?? ''} disabled={locked} onValueChange={value => onFields({ ...fields, groupId: value || null })}>
          <SelectTrigger size="sm" aria-label={t('对话分组')} className="text-muted-foreground hover:bg-muted min-w-0 border-transparent px-1.5 text-xs dark:bg-transparent">
            <Folder className="size-3.5" /><span className="max-w-40 truncate">{group?.name ?? t('未选择分组')}</span>
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false}>
            <SelectItem value="">{t('未选择分组')}</SelectItem>
            {groups.map(group => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}
          </SelectContent>
        </Select>
        {filePicker}
        {dataPicker}
        {!empty && selection && <Button type="button" size="icon-xs" variant="ghost" title={saveLabel}
          aria-label={saveLabel} disabled={locked} className="text-muted-foreground ml-auto" onClick={() => void save()}><Save /></Button>}
      </div>
      <InputGroup className="border-border/85 dark:bg-card/80 rounded-[14px] shadow-xs has-disabled:bg-background has-disabled:opacity-100 dark:has-disabled:bg-card">
        <ComposerPrimitive.Input data-slot="input-group-control" aria-label={t('消息')} maxLength={32_000}
          maxRows={8} addAttachmentOnPaste={false} autoFocus
          className={cn('w-full resize-none bg-transparent px-3.5 py-3 text-sm leading-6 outline-none placeholder:text-muted-foreground',
            hasHistory ? 'min-h-[60px]' : 'min-h-[92px]')}
          placeholder={t(hasHistory ? '继续对话…' : '说说要做什么…')} />
        <InputGroupAddon align="block-end" className="flex-wrap gap-1.5 px-2.5 pt-1 pb-2.5">
          <BrowserPicker scope={catalog.scope} choices={choices} profiles={profiles} disabled={locked}
            target={fields.browserTarget} profileId={fields.profileId}
            onChange={(browserTarget, profileId) => onFields({ ...fields, profileId, browserTarget })} />
          <div className="ml-auto flex min-w-0 items-center gap-1">
            <ModelPicker catalog={catalog} capabilities={capabilities} selection={selection} onSelect={onSelect} onSettings={() => void save(true)} disabled={locked} />
            {running ? (
              <ComposerPrimitive.Cancel className={sendClass} aria-label={t('停止生成')} title={t('停止生成')}>
                <Square className="size-3.5 fill-current" />
              </ComposerPrimitive.Cancel>
            ) : selection ? (
              <ComposerPrimitive.Send className={sendClass} aria-label={t('发送')} title={t('发送')}><ArrowUp /></ComposerPrimitive.Send>
            ) : (
              <Button type="submit" className={sendClass} size="icon-sm" aria-label={saveLabel} title={saveLabel} disabled={empty || locked}><Save /></Button>
            )}
          </div>
        </InputGroupAddon>
      </InputGroup>
      {profiles.status === 'error' && !fields.browserTarget && (
        <div className="text-muted-foreground mt-1 flex items-center justify-center gap-2 text-xs">
          <span role="alert">{t(profiles.error)}</span>
          <Button type="button" variant="link" size="sm" onClick={profiles.refresh}>{t('重新加载')}</Button>
        </div>
      )}
    </ComposerPrimitive.Root>
  )
}

export function NewConversation({ initialGroupId, draft, history, catalog }: Props) {
  const { t } = useLocale()
  const { groups, busy } = useChats()
  const { send, stop, activity } = useChatRuns()
  const profiles = useCoreQuery(client => client.workspace.fingerprints.options())
  const plugins = useCoreQuery(client => client.plugins.list())
  const entries = plugins.data?.scope === catalog.scope ? plugins.data.entries : []
  const browserPlugin = entries.find(item => item.manifest.id === browserPluginId && item.enabled)
  const filePlugin = entries.find(item => item.manifest.id === filePluginId && item.enabled && item.permissions.includes('read'))
  const dataPlugin = entries.find(item => item.manifest.id === dataPluginId && item.enabled && item.permissions.includes('read'))
  const { generation } = useCore()
  const [grant, setGrant] = useState<{ key: string; access: DataAccess; expiresAt?: number }>()
  const [pending, setPending] = useState(false)
  const [overrides, setOverrides] = useState<Fields>()
  const { state } = useLocation()
  // Importing the first table creates a draft and changes routes before any model call.
  const [choice, setChoice] = useState<ModelSelection | undefined>(() =>
    draft && !history.messages.length && state?.importScope === catalog.scope
      ? modelSelectionSchema.safeParse(state.importSelection).data : undefined)
  const fields: Fields = overrides ?? {
    groupId: draft?.groupId ?? initialGroupId ?? null,
    profileId: draft?.profileId ?? null,
    browserTarget: draft?.browserTarget,
  }
  const groupId = groups.some(group => group.id === fields.groupId) ? fields.groupId : null
  const hasHistory = history.messages.length > 0
  const last = history.messages.at(-1)
  const running = last?.status === 'streaming'
  const active = draft && running && activity[draft.id]?.replyId === last.id ? activity[draft.id] : undefined
  const locked = busy || pending || running
  // An unavailable provider must never silently send old messages to today's default service.
  const wanted = choice ?? history.selection ?? (hasHistory ? null : catalog.defaultModel)
  const provider = wanted && catalog.providers.find(item => item.id === wanted.providerId && item.models.includes(wanted.modelId))
  const selection = provider ? wanted : null
  const unavailable = !selection && (hasHistory || wanted)
  const changed = !!selection && history.selection && history.selection.providerId !== selection.providerId
  const profile = profiles.data?.find(item => item.id === fields.profileId)
  const choices = useBrowserChoices(catalog.scope, fields.browserTarget)
  const endpoint = provider && URL.parse(provider.baseURL)?.origin
  const capabilityQuery = useCoreQuery(client => client.models.capabilities({ scope: catalog.scope }), [catalog.scope])
  const capabilities = capabilityQuery.data ?? []
  const selectedInfo = capabilities.find(item => item.providerId === selection?.providerId)?.models.find(item => item.id === selection?.modelId)
  const unsupported = (browserPlugin || dataPlugin) && !!selectedInfo?.toolsUnsupported
  const alternative = unsupported && capabilities.flatMap(item => item.models.filter(m =>
    m.capabilities.includes('tools') && !m.deprecated).map(model => ({ providerId: item.providerId, modelId: model.id })))[0]
  const canUseBrowser = Boolean(browserPlugin && !unsupported && selection && endpoint &&
    (fields.browserTarget ? choices.available : !fields.profileId || profile?.kernel === 'm159'))
  // Bind consent to exactly one recipient, thread, plugin revision and desktop connection.
  const grantKey = JSON.stringify([generation, catalog.scope, draft?.id, plugins.data?.revision, selection?.providerId,
    selection?.modelId, endpoint, fields.profileId, fields.browserTarget, !!unsupported])
  const producerId = canUseBrowser ? browserPluginId : undefined
  const dataAccess = grant?.key === grantKey && dataPlugin && !unsupported &&
    (!grant.access.currentPluginId || grant.access.currentPluginId === producerId) ? grant.access : undefined
  useLayoutEffect(() => {
    if (grant && !dataAccess) setGrant(undefined)
  }, [grant, dataAccess])
  useEffect(() => {
    if (!grant?.expiresAt || grant.key !== grantKey) return
    const timeout = window.setTimeout(() => {
      setGrant(undefined)
      toast.add({ type: 'error', title: t('所选表格已失效，请重新选择。') })
    }, Math.max(0, grant.expiresAt - Date.now()))
    return () => window.clearTimeout(timeout)
  }, [grant, grantKey, t])
  const notice = unavailable ? t('原模型不可用，请重新选择模型。')
    : !selection ? t('配置模型即可开始对话，也可以先在本机保存草稿。')
    : changed ? t('发送或重新生成时，对话历史将一并发送至 {name}。', { name: provider!.name })
    : unsupported ? t('此模型不支持工具调用，请切换模型后再使用插件。')
    : dataPlugin && !canUseBrowser ? t('可从「数据」中选择本轮使用的表格。')
    : !browserPlugin && plugins.data ? t('请先在 Agent 插件中启用浏览器插件并授予读取权限。')
    : !canUseBrowser ? t('请选择可用的 m159 配置、本地浏览器或第三方环境。')
    : !browserPlugin?.permissions.includes('navigate') ? t('当前无权打开网页，可在插件权限中允许导航。')
    : t('需要时会自动打开网页。读取页面或操作元素前会请你确认。')

  async function submit(message?: string, recover = false): Promise<void> {
    if (!selection || locked || (message === undefined && last?.pluginIds?.length)) return
    setGrant(undefined)
    if (dataAccess && message !== undefined && !recover && grant?.expiresAt && grant.expiresAt <= Date.now()) {
      toast.add({ type: 'error', title: t('所选表格已失效，请重新选择。') })
      if (!runtime.thread.composer.getState().text) runtime.thread.composer.setText(message)
      return
    }
    setPending(true)
    try {
      const accepted = await send({
        ...fields, groupId, selection, scope: catalog.scope, ...(draft && { id: draft.id }),
        ...(message !== undefined ? { message } : { retry: true }),
        ...(recover && { recover: true as const }),
        ...(dataAccess && message !== undefined && !recover && { dataAccess }),
      })
      if (accepted) setOverrides(undefined)
      else if (!recover && message && !runtime.thread.composer.getState().text) runtime.thread.composer.setText(message)
    } finally {
      setPending(false)
    }
  }

  const runtime = useExternalStoreRuntime({
    messages: history.messages, convertMessage, isRunning: running,
    isSendDisabled: !selection || locked,
    onNew: async message => {
      const part = message.content[0]
      if (part?.type === 'text') await submit(part.text)
    },
    onCancel: async () => { if (draft) await stop(catalog.scope, draft.id) },
    onReload: selection && !last?.pluginIds?.length ? () => submit() : undefined,
  })
  const initialText = useRef(draft?.message)
  useLayoutEffect(() => {
    if (initialText.current) runtime.thread.composer.setText(initialText.current)
  }, [runtime])
  const interrupted = last?.pluginIds?.includes(browserPluginId) && (last.status === 'stopped' || last.status === 'error')
  const canRecover = interrupted && canUseBrowser && last?.browserKey === (fields.profileId ?? chatBrowserKey(fields.browserTarget)) && !changed
  const recording = useCoreQuery(async client => {
    if (!draft?.profileId || running || !last?.pluginIds?.includes(browserPluginId) || draft.profileId !== last.browserKey) return false
    return client.workflows.hasRecording({ scope: catalog.scope, thread: draft.id })
  }, [catalog.scope, draft?.id, draft?.profileId, last?.id, running])

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="relative flex h-full min-h-0 w-full flex-col overflow-hidden" data-testid="new-conversation-page">
        {!hasHistory && <>
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(640px_280px_at_50%_14%,color-mix(in_srgb,var(--primary)_12%,transparent),transparent_72%),radial-gradient(460px_240px_at_78%_22%,color-mix(in_srgb,var(--accent-teal)_9%,transparent),transparent_74%)]" />
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,color-mix(in_srgb,var(--foreground)_9%,transparent)_1px,transparent_1.2px)] bg-[length:24px_24px] [mask-image:radial-gradient(ellipse_78%_66%_at_50%_42%,black_28%,transparent_88%)]" />
          <ThemeBackdrop scope="chat" />
        </>}
        <ThreadPrimitive.Viewport className="relative z-10 flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
          {hasHistory && draft && <Messages scope={catalog.scope} id={draft.id} />}
          <ThreadPrimitive.ViewportFooter className={cn('mx-auto w-full shrink-0 px-4 sm:px-6',
            hasHistory ? 'from-background via-background sticky bottom-0 max-w-[760px] bg-gradient-to-t via-90% pt-3 pb-4'
              : 'my-auto max-w-[740px] pt-8 pb-16')}>
            {hasHistory ? (
              <ThreadPrimitive.ScrollToBottom aria-label={t('滚动到底部')} className={buttonVariants({
                size: 'icon-sm', variant: 'outline', className: 'absolute bottom-full left-1/2 -translate-x-1/2 rounded-full shadow-sm disabled:hidden',
              })}><ArrowDown /></ThreadPrimitive.ScrollToBottom>
            ) : (
              <div className="mb-6 text-center">
                <h1 className="font-display text-[23px] leading-8 font-medium tracking-[-0.015em] wrap-anywhere">{draft?.title ?? t('今天想做什么？')}</h1>
                <p className="text-muted-foreground mx-auto mt-2 max-w-lg text-sm">{notice}</p>
              </div>
            )}
            {active?.type === 'plugin' && (
              <p role="status" className="text-muted-foreground mb-2 text-sm">{t(active.progress.description)}</p>
            )}
            {draft && active?.type === 'browser' && (
              <BrowserProgressPanel key={[active.replyId, active.progress.phase, active.progress.step, active.progress.requestId].join('/')}
                id={draft.id} scope={catalog.scope} replyId={active.replyId} progress={active.progress} endpoint={endpoint ?? undefined} />
            )}
            {draft && !running && (canRecover || recording.data) && <div className="mb-2 flex flex-wrap items-center justify-end gap-2">
              {canRecover && <Button type="button" size="sm" variant="outline" data-testid="recover-browser" disabled={locked}
                onClick={() => void submit(t('只读检查当前页面，判断上次任务的完成情况。不要重复操作。上次指令为「{task}」。', {
                  task: history.messages.at(-2)?.text.slice(0, 30_000) ?? '',
                }), true)}><ScanEye />{t('只读核对中断任务')}</Button>}
              {recording.data && <Link className={buttonVariants({ size: 'sm', variant: 'outline' })}
                to={'/workflows?thread=' + draft.id}><Workflow />{t('保存为工作流')}</Link>}
            </div>}
            {alternative && !locked && (
              <div className="mb-2 flex justify-center">
                <Button variant="outline" size="sm" className="max-w-full" onClick={() => setChoice(alternative)}>
                  <span className="truncate">{t('切换到支持工具的模型 {model}', { model:
                    catalog.providers.find(item => item.id === alternative.providerId)?.name + ' · ' + alternative.modelId })}</span>
                </Button>
              </div>
            )}
            <ConversationComposer fields={{ ...fields, groupId }} catalog={catalog} capabilities={capabilities} selection={selection}
              profiles={profiles} choices={choices}
              filePicker={filePlugin && plugins.data && <FilePicker key={grantKey} scope={catalog.scope} id={draft?.id}
                fields={{ ...fields, groupId }} selection={selection} revision={plugins.data.revision}
                disabled={locked} onChange={() => setGrant(undefined)} />}
              dataPicker={dataPlugin && plugins.data && endpoint && selection && <DataPicker key={grantKey + producerId} revision={plugins.data.revision}
                scope={catalog.scope} id={draft?.id} disabled={locked || !!unsupported} endpoint={endpoint}
                plugins={entries} permissions={dataPlugin.permissions} access={dataAccess}
                producer={producerId ? {
                  pluginId: producerId, title: t('本轮新采集的表格'), description: t('浏览器读取和表格采集仍需单独批准。'),
                } : undefined}
                onChange={(access, expiresAt) => setGrant(access ? { key: grantKey, access, expiresAt } : undefined)} />}
              onFields={setOverrides} onSelect={setChoice}
              draft={draft} locked={locked} hasHistory={hasHistory} />
            {hasHistory && <p role="status" className={cn('mt-2 text-center text-xs wrap-anywhere', changed || unavailable ? 'text-foreground' : 'text-muted-foreground')}>{notice}</p>}
          </ThreadPrimitive.ViewportFooter>
        </ThreadPrimitive.Viewport>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}
