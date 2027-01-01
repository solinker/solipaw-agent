import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, ChevronDown, Eye, EyeOff, ListRestart, LockKeyhole, PlugZap } from 'lucide-react'
import type { ModelCatalog, ModelConnection, ModelProvider } from '@solipaw/api/desktop'
import { aiProtocols, aiProtocolSchema, modelCapabilities, openRouterEndpoint, protocolEndpoint, protocolExamples, protocolNames,
  type AiProtocol } from '@solipaw/contracts/ai-catalog'
import { Button } from '@solipaw/ui/components/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@solipaw/ui/components/collapsible'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@solipaw/ui/components/dialog'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { NativeSelect, NativeSelectOption } from '@solipaw/ui/components/native-select'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Textarea } from '@solipaw/ui/components/textarea'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from '@/providers/desktop-provider'
import { firstModel, nextProviderName, type ProviderPreset } from '../lib/provider-presets'
import { ProviderLogo } from './provider-logo'
import { ProviderModels } from './provider-models'
import { useSettings } from './settings-provider'

type Action = 'discover' | 'test' | 'save'

export function ProviderDialog({ catalog, provider, preset, onClose, onSaved }: {
  catalog: ModelCatalog
  provider?: ModelProvider
  preset?: ProviderPreset
  onClose: () => void
  onSaved: (catalog: ModelCatalog) => void
}) {
  const { t, locale } = useLocale()
  const { client } = useCore()
  const { setDirty, setNavigationBlocked } = useSettings()
  const initialName = provider?.name ?? (preset ? nextProviderName(locale === 'en-US' && preset.nameEn || preset.name, catalog.providers) : '')
  const initialProtocol = provider ? provider.protocol ?? 'openai-chat' : preset?.protocol ?? 'openai-chat'
  const [protocol, setProtocol] = useState<AiProtocol>(initialProtocol)
  const [authorization, setAuthorization] = useState<string>()
  const initialURL = provider?.baseURL ?? protocolEndpoint(preset?.baseURL ?? '', initialProtocol)
  const initialModels = provider?.models ?? firstModel(preset)
  const [name, setName] = useState(initialName)
  const [baseURL, setBaseURL] = useState(initialURL)
  const [showKey, setShowKey] = useState(false)
  const [keyReset, setKeyReset] = useState(false)
  const keyRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const discoverRef = useRef<HTMLButtonElement>(null)
  const [apiKey, setApiKey] = useState('')
  const [clearKey, setClearKey] = useState(false)
  const [prompt, setPrompt] = useState(provider?.systemPrompt ?? '')
  const [models, setModels] = useState(initialModels)
  const [input, setInput] = useState('')
  const [discovered, setDiscovered] = useState<string[]>([])
  const currentDefault = catalog.defaultModel
  const providerDefault = currentDefault && currentDefault.providerId === provider?.id ? currentDefault.modelId : ''
  const [preferred, setPreferred] = useState(providerDefault)
  const [selected, setSelected] = useState(providerDefault)
  const [busy, setBusy] = useState<Action | 'authorize'>()
  const [error, setError] = useState('')
  const [tested, setTested] = useState('')
  const request = useRef<AbortController | null>(null)

  const pending = input.trim()
  const included = pending && !models.includes(pending) ? [...models, pending] : models
  const testId = included.includes(selected) ? selected : included[0]
  const useDefault = !currentDefault || !!providerDefault || !!preferred
  const defaultId = useDefault ? (included.includes(preferred) ? preferred : included[0] ?? '') : ''
  const endpoint = baseURL.trim().replace(/\/+$/, '')
  const officialURL = protocolEndpoint(preset?.baseURL ?? '', protocol)
  const atPreset = preset && endpoint === officialURL
  const nativeProtocol = atPreset ? aiProtocols.find(item => item !== 'openai-chat' &&
    protocolExamples[item] === protocolEndpoint(endpoint, item)) : undefined
  const protocols = nativeProtocol ? aiProtocols.filter(item => item === 'openai-chat' || item === nativeProtocol || item === protocol) : aiProtocols
  const openRouter = endpoint === openRouterEndpoint && protocol === 'openai-chat'
  const local = atPreset && preset.category === '本地部署' && !preset.requiresKey
  const choices = discovered.length ? discovered : atPreset ? preset.models.map(model => model.id) : []
  const invalidKey = !!apiKey && !/^[!-~]+$/.test(apiKey)
  const keepingKey = provider?.hasKey && !apiKey && !clearKey && !authorization
  const changedURL = keepingKey && endpoint !== provider.baseURL
  const changedProtocol = keepingKey && protocol !== initialProtocol
  const needsKey = atPreset && preset.requiresKey && !apiKey && !keepingKey && !authorization
  const blocked = !!busy || !baseURL.trim() || changedURL || changedProtocol || (keepingKey && !catalog.secretsAvailable) || invalidKey
  const canSave = !blocked && (!needsKey || clearKey) && !!name.trim() && included.length > 0
  const canRequest = !blocked && !needsKey
  const dirty = !!authorization || protocol !== initialProtocol || name !== initialName || baseURL !== initialURL || preferred !== providerDefault ||
    !!apiKey || clearKey || prompt !== (provider?.systemPrompt ?? '') || !!pending ||
    models.length !== initialModels.length || models.some((model, index) => model !== initialModels[index])

  useEffect(() => {
    setDirty(dirty)
    setNavigationBlocked(busy === 'save')
  }, [dirty, busy, setDirty, setNavigationBlocked])
  useEffect(() => () => {
    request.current?.abort()
    setDirty(false)
    setNavigationBlocked(false)
  }, [setDirty, setNavigationBlocked])

  useEffect(() => () => {
    if (authorization) void client.models.discardAuthorization({ scope: catalog.scope, authorization }).catch(() => {})
  }, [authorization, client, catalog.scope])

  async function authorize() {
    if (request.current || !openRouter) return
    const controller = new AbortController()
    request.current = controller
    setBusy('authorize')
    setError('')
    try {
      const ticket = await client.models.authorizeOpenRouter({ scope: catalog.scope }, { signal: controller.signal })
      if (controller.signal.aborted) {
        void client.models.discardAuthorization({ scope: catalog.scope, ...ticket }).catch(() => {})
        return
      }
      setAuthorization(ticket.authorization)
      setApiKey('')
      setShowKey(false)
      setClearKey(false)
      setKeyReset(false)
      resetConnection()
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '操作失败，请重试。')
    } finally {
      setBusy(undefined)
      request.current = null
    }
  }

  function resetConnection() {
    setDiscovered([])
    setTested('')
    setError('')
  }

  function toggleModel(id: string) {
    setError('')
    setTested('')
    if (models.includes(id)) {
      const remaining = models.filter(item => item !== id)
      setModels(remaining)
      if (id === defaultId) setPreferred(remaining[0] ?? '')
    } else if (models.length >= 500) {
      setError('每个服务商最多添加 500 个模型。')
      return
    } else {
      setModels([...models, id])
      setSelected(id)
    }
    if (pending === id) setInput('')
  }

  async function run(action: Action) {
    if (request.current || !(action === 'save' ? canSave : canRequest)) return
    setError('')
    setTested('')
    if (action === 'save' && included.length > 500) return setError('每个服务商最多添加 500 个模型。')
    if (action !== 'discover' && !testId) return setError('请先添加模型 ID。')
    const connection: ModelConnection = {
      scope: catalog.scope,
      ...(provider && { id: provider.id }),
      baseURL: baseURL.trim(), protocol,
      ...(authorization && { authorization }),
      ...(apiKey ? { apiKey } : clearKey ? { apiKey: null } : {}),
    }
    const controller = new AbortController()
    const { signal } = controller
    request.current = controller
    setBusy(action)
    try {
      if (action === 'discover') {
        const choices = await client.models.discover(connection, { signal })
        if (!choices.length) setError('模型服务未返回可用的模型列表，请手动添加模型 ID。')
        setDiscovered(choices)
      } else if (action === 'test') {
        await client.models.test({ ...connection, modelId: testId }, { signal })
        setTested(testId)
      } else {
        const result = await client.models.save({
          ...connection, name: name.trim(), models: included, systemPrompt: prompt.trim(),
          ...(defaultId && { defaultModel: defaultId }),
          ...(atPreset ? { presetId: preset.id } : provider?.presetId && endpoint === provider.baseURL ? { presetId: provider.presetId } : {}),
        })
        if (!signal.aborted) onSaved(result)
      }
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : '操作失败，请重试。')
    } finally {
      request.current = null
      setBusy(undefined)
    }
  }

  function changeAddress(value: string) {
    setBaseURL(value)
    if (value.trim().replace(/\/+$/, '') === endpoint) return
    if (apiKey || authorization) {
      setAuthorization(undefined)
      setKeyReset(true)
      setApiKey('')
      setShowKey(false)
    }
    resetConnection()
  }

  function changeProtocol(next: AiProtocol) {
    if (next === protocol) return
    setProtocol(next)
    changeAddress(protocolEndpoint(endpoint, next))
    setAuthorization(undefined)
    resetConnection()
  }

  const addressFields = (
    <>
      <div className="space-y-2">
        <Label htmlFor="provider-name">{t('服务商名称')}</Label>
        <Input ref={nameRef} id="provider-name" placeholder={t('我的模型服务')} value={name} required maxLength={100}
          autoComplete="off" onChange={event => setName(event.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="provider-base-url">{t('服务地址')} (Base URL)</Label>
        <Input id="provider-base-url" type="url" placeholder={protocolExamples[protocol]} value={baseURL}
          autoComplete="off" spellCheck={false} required maxLength={2048}
          onChange={event => changeAddress(event.target.value)} />
        <p className="text-muted-foreground text-xs">{t('填写 API 根地址。仅本机地址允许 HTTP。')}</p>
      </div>
    </>
  )
  const keyWarning = invalidKey ? 'API Key 只能包含可见的 ASCII 字符，不能包含空格。'
    : !catalog.secretsAvailable ? '本机加密不可用，无法使用 API Key。'
      : changedURL ? '更换服务地址后，请重新输入或清除 API Key。'
        : changedProtocol ? '更换协议后，请重新输入或清除 API Key。' : ''

  const keyFields = (
    <div className="space-y-2">
      {openRouter && (
        <div className="space-y-1.5">
          {authorization ? (
            <div className="flex items-center justify-between gap-2">
              <span role="status" className="text-success text-sm">{t('授权成功，请保存配置。')}</span>
              <Button size="xs" variant="ghost" onClick={() => setAuthorization(undefined)}>{t('放弃授权')}</Button>
            </div>
          ) : (
            <Button data-testid="authorize-openrouter" variant="outline" className="w-full" disabled={!catalog.secretsAvailable}
              onClick={() => void authorize()}>
              {busy === 'authorize' ? <Spinner /> : <ArrowUpRight aria-hidden />}
              {t(busy === 'authorize' ? '请在浏览器中完成授权…' : provider?.authorized ? '重新授权 OpenRouter' : '使用 OpenRouter 授权')}
            </Button>
          )}
          <p className="text-muted-foreground text-xs">{t('授权会在 OpenRouter 创建密钥。保存后仅在本机加密存储，可在服务商后台撤销。')}</p>
        </div>
      )}
      {keyReset && <p className="text-warning text-xs" role="status">{t('地址已更改，刚输入的密钥已清空。如需密钥，请重新填写。')}</p>}
      {!authorization && <>
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="provider-api-key">API Key</Label>
          {atPreset && preset.keyURL && (
            <a className="text-link hover:text-link-hover inline-flex items-center gap-0.5 text-xs hover:underline"
              href={preset.keyURL} target="_blank" rel="noopener noreferrer">
              {t('获取 API Key')}<ArrowUpRight aria-hidden className="size-3.5" />
            </a>
          )}
        </div>
        <div className="relative">
          <Input ref={keyRef} id="provider-api-key" type={showKey ? 'text' : 'password'} autoComplete="new-password" spellCheck={false}
            aria-invalid={!!keyWarning} aria-describedby="provider-key-description" className="pr-9"
            maxLength={8192} value={apiKey} disabled={!catalog.secretsAvailable}
            placeholder={t(clearKey ? '保存后会清除原密钥' : provider?.hasKey ? '已保存，留空保留原密钥'
              : atPreset && preset.requiresKey ? '粘贴 API Key' : '无需密钥时可留空')}
            onChange={event => { setApiKey(event.target.value.trim()); setClearKey(false); setKeyReset(false); resetConnection() }} />
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground absolute top-1/2 right-0.5 -translate-y-1/2"
            aria-label={t(showKey ? '隐藏密钥' : '显示密钥')} disabled={!apiKey} onClick={() => setShowKey(!showKey)}>
            {showKey ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </Button>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p id="provider-key-description" className={keyWarning ? 'text-warning text-xs' : 'text-muted-foreground flex items-center gap-1 text-xs'}>
            {!keyWarning && <LockKeyhole aria-hidden className="size-3 shrink-0" />}
            {t(keyWarning || '密钥在本机加密保存，仅随请求发给此服务商。')}
          </p>
          {provider?.hasKey && (
            <Button variant="link" size="xs" className="h-auto p-0" data-testid="clear-provider-key"
              onClick={() => { setApiKey(''); setShowKey(false); setKeyReset(false); setClearKey(!clearKey); resetConnection() }}>
              {t(clearKey ? '撤销清除' : '清除密钥')}
            </Button>
          )}
        </div>
      </>}
    </div>
  )

  const testCost = <p id="test-model-cost" className="text-muted-foreground flex-1 text-xs">{t('测试会发送一条简短消息，可能产生费用。')}</p>

  return (
    <Dialog open disablePointerDismissal onOpenChange={open => { if (!open && busy !== 'save') onClose() }}>
      <DialogContent className="max-h-[calc(100dvh-5rem)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-lg"
        initialFocus={!preset ? nameRef : local ? discoverRef : keyRef} showCloseButton={busy !== 'save'}>
        <DialogHeader className="min-w-0 flex-row items-center gap-3 pr-6">
          <ProviderLogo preset={atPreset ? preset : undefined} />
          <div className="min-w-0 space-y-1">
            <DialogTitle className="truncate leading-6 font-semibold">
              {provider ? t('编辑 {name}', { name: provider.name }) : preset ? t('添加 {name}', { name: initialName }) : t('自定义服务商')}
            </DialogTitle>
            <DialogDescription className="line-clamp-2 text-xs wrap-anywhere" title={preset ? baseURL : undefined}>
              {preset ? baseURL : t('先选择接口协议并核实地址，再填写 API Key。')}
            </DialogDescription>
          </div>
        </DialogHeader>
        <ScrollArea className="-mx-1" contentClassName="p-1">
          <fieldset disabled={!!busy} className="min-w-0 space-y-4" onChange={() => setError('')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="shrink-0" htmlFor="provider-protocol">{t('接口协议')}</Label>
              {nativeProtocol && nativeProtocol !== protocol && (
                <Button variant="link" size="xs" className="ml-auto" onClick={() => changeProtocol(nativeProtocol)}>
                  {t('使用原生接口')}
                </Button>
              )}
              <NativeSelect className="min-w-0" id="provider-protocol" value={protocol}
                onChange={event => changeProtocol(aiProtocolSchema.parse(event.target.value))}>
                {protocols.map(item => <NativeSelectOption key={item} value={item}>{protocolNames[item]}</NativeSelectOption>)}
              </NativeSelect>
            </div>
            {preset && provider && provider.baseURL !== officialURL && !atPreset && (
              <div className="bg-muted space-y-2 rounded-lg p-3 text-xs wrap-anywhere">
                <p>{t('官方地址已更新。当前配置仍使用原地址，切换后需重新配置密钥。')}</p>
                <p>{officialURL}</p>
                <Button size="sm" variant="outline" onClick={() => changeAddress(officialURL)}>{t('使用新地址')}</Button>
              </div>
            )}
            {atPreset && (preset.siteURL || preset.docsURL) && (
              <div className="text-link flex gap-4 text-xs">
                {preset.siteURL && <a href={preset.siteURL} target="_blank" rel="noopener noreferrer">{t('官方网站')} ↗</a>}
                {preset.docsURL && <a href={preset.docsURL} target="_blank" rel="noopener noreferrer">{t('开发文档')} ↗</a>}
              </div>
            )}
            {!preset && addressFields}
            {!local && keyFields}
            {local && <p className="text-muted-foreground text-sm">{t('先启动本地服务，再获取已安装的模型或手动输入模型 ID。')}</p>}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <Label htmlFor="provider-model-id">
                  {t('对话模型')}
                  <span className="text-muted-foreground text-xs font-normal" role="status">
                    {discovered.length ? t('已获取 {count} 个', { count: discovered.length }) : choices.length ? t('预设') : ''}
                    {models.length > 0 && <span className="ml-1.5">{t('已选 {count} 个', { count: models.length })}</span>}
                  </span>
                </Label>
                <Button ref={discoverRef} size="sm" variant={local ? 'outline' : 'ghost'} data-testid="discover-models"
                  disabled={!canRequest} onClick={() => void run('discover')}>
                  {busy === 'discover' ? <Spinner /> : <ListRestart aria-hidden />}{t('获取模型列表')}
                </Button>
              </div>
              <ProviderModels choices={choices} fetched={!!discovered.length} models={models} defaultId={defaultId}
                saved={provider?.models} metadata={atPreset ? preset.models.map(model => modelCapabilities(endpoint, model)) : undefined}
                onToggle={toggleModel} onDefault={id => { setPreferred(id); setSelected(id); setTested('') }}
                input={input} onInput={value => { setInput(value); setSelected(value.trim()); setTested('') }} />
            </div>
            {testId && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  {included.length > 1 ? (
                    <NativeSelect id="provider-test-model" className="min-w-0 flex-1" aria-label={t('测试模型')}
                      value={testId} onChange={event => { setSelected(event.target.value); setTested('') }}>
                      {included.map(model => <NativeSelectOption value={model} key={model}>{model}</NativeSelectOption>)}
                    </NativeSelect>
                  ) : testCost}
                  <Button variant="outline" disabled={!canRequest} data-testid="test-model"
                    aria-describedby="test-model-cost" onClick={() => void run('test')}>
                    {busy === 'test' ? <Spinner /> : <PlugZap aria-hidden />}{t('测试连接')}
                  </Button>
                </div>
                {included.length > 1 && testCost}
              </div>
            )}
            <Collapsible defaultOpen={!!provider?.systemPrompt || (local && provider?.hasKey)} className="border-t pt-3">
              <CollapsibleTrigger data-testid="provider-advanced" className="group flex w-full items-center justify-between text-sm font-medium">
                {t('高级设置')}<ChevronDown aria-hidden className="text-muted-foreground size-4 group-data-[panel-open]:rotate-180" />
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-4 pt-4">
                {preset && addressFields}
                {local && keyFields}
                <div className="space-y-2">
                  <Label htmlFor="provider-system-prompt">{t('系统提示词')}</Label>
                  <Textarea id="provider-system-prompt" value={prompt} maxLength={32000} className="max-h-44"
                    placeholder={t('可选，应用于此服务商下的所有模型')} onChange={event => setPrompt(event.target.value)} />
                </div>
              </CollapsibleContent>
            </Collapsible>
          </fieldset>
        </ScrollArea>
        <DialogFooter className="min-w-0 sm:items-center">
          {error && <p className="text-destructive mr-auto min-w-0 text-xs wrap-anywhere" role="alert">{t(error)}</p>}
          {tested && <p className="text-success mr-auto flex items-center gap-1 text-xs" role="status"><Check className="size-4" />{t('连接成功')}</p>}
          <Button variant="outline" disabled={busy === 'save'} onClick={() => {
            if (busy === 'authorize') request.current?.abort()
            else onClose()
          }}>{t(busy === 'authorize' ? '取消授权' : '取消')}</Button>
          <Button data-testid="save-provider" disabled={!canSave}
            onClick={() => void run('save')}>
            {busy === 'save' && <Spinner />}{t('保存')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
