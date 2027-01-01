import { modelCapabilities, protocolEndpoint, type AiCatalog } from '@solipaw/contracts/ai-catalog'
import type { OpenRouterAuth } from './openrouter-auth'
import type { AgentPlugin, PluginPolicy } from '@solipaw/agent-core'
import { createHash, randomUUID } from 'node:crypto'
import {
  modelCatalogSchema, modelSaveSchema, type ModelCatalog, type ModelConnection,
  type ModelProvider, type ModelSave, type ModelSelection,
} from '@solipaw/api/desktop'
import type { LocalDatabase } from '../storage/db/database'
import { KeyValueRepository, SecretRepository } from '../storage/repositories'
import type { SecretBox } from '../storage/secret-box'
import { canonicalBaseURL, checkKey, checkModelPath, discoverModels, ModelRequestError, streamReply, testConnection } from './transport'

export { ModelRequestError }

const catalogKey = (scope: string) => 'models:' + scope
const invalid = () => new ModelRequestError('模型服务配置无效，请检查输入。')
const locked = () => new ModelRequestError('本机加密不可用，无法使用 API Key。')

// Bind credentials to both destination and wire protocol. Chat Completions owns the original slot.
function slot({ id, baseURL, protocol = 'openai-chat' }: ModelProvider) {
  const target = protocol === 'openai-chat' ? baseURL : protocol + '\n' + baseURL
  return id + ':' + createHash('sha256').update(target).digest('hex')
}

function requireProvider(catalog: ModelCatalog, id: string) {
  const provider = catalog.providers.find(entry => entry.id === id)
  if (!provider) throw new ModelRequestError('模型服务已删除，请重新选择。')
  return provider
}

function selected(catalog: ModelCatalog, { providerId, modelId }: ModelSelection) {
  const provider = requireProvider(catalog, providerId)
  if (!provider.models.includes(modelId)) throw new ModelRequestError('模型不可用，请重新选择。')
  return provider
}

function validateConnection(input: ModelConnection, existing?: ModelProvider) {
  const baseURL = canonicalBaseURL(input.baseURL)
  if (input.apiKey === undefined && existing?.hasKey && baseURL !== existing.baseURL)
    throw new ModelRequestError('更换服务地址后，请重新输入或清除 API Key。')
  if (input.apiKey === undefined && existing?.hasKey &&
      (input.protocol ?? existing.protocol ?? 'openai-chat') !== (existing.protocol ?? 'openai-chat'))
    throw new ModelRequestError('更换协议后，请重新输入或清除 API Key。')
  if (typeof input.apiKey === 'string') checkKey(input.apiKey)
  return baseURL
}

/** All metadata stays in the current local workspace. Only encrypted key bytes enter secrets. */
export class ModelProviders {
  private readonly values: KeyValueRepository
  constructor(private readonly db: LocalDatabase, private readonly box: SecretBox | null,
    private readonly directory?: () => AiCatalog, private readonly oauth?: OpenRouterAuth) {
    this.values = new KeyValueRepository(db)
  }

  async authorizeOpenRouter(scope: string, signal: AbortSignal) {
    if (!this.box) throw locked()
    if (!this.oauth) throw invalid()
    return this.oauth.authorize(scope, signal)
  }

  discardAuthorization(scope: string, id: string) {
    this.oauth?.discard(scope, id)
  }

  private credential(input: ModelConnection) {
    if (!input.authorization) return input.apiKey
    if (!this.oauth) throw invalid()
    return this.oauth.resolve(input)
  }

  private metadata(provider: ModelProvider) {
    const preset = this.directory?.().providers.find(item => protocolEndpoint(item.baseURL, provider.protocol ?? 'openai-chat') === provider.baseURL &&
      (!provider.presetId || item.id === provider.presetId))
    return preset?.models.filter(model => provider.models.includes(model.id))
      .map(model => modelCapabilities(provider.baseURL, model)) ?? []
  }

  capabilities(scope: string) {
    return this.list(scope).providers.map(provider => ({ providerId: provider.id, models: this.metadata(provider) }))
  }

  private credentials(scope: string) {
    return new SecretRepository(this.db, this.box, Date.now, 'modelProvider:' + scope)
  }

  list(scope: string): ModelCatalog {
    const stored = this.values.get<Pick<ModelCatalog, 'providers' | 'defaultModel'>>(catalogKey(scope))
    const result = modelCatalogSchema.safeParse({
      providers: [], defaultModel: null, ...stored, scope, secretsAvailable: Boolean(this.box),
    })
    if (!result.success) throw invalid()
    return result.data
  }

  private persist(catalog: ModelCatalog) {
    const { scope, providers, defaultModel } = catalog
    this.values.set(catalogKey(scope), { providers, defaultModel })
    return catalog
  }

  save(raw: ModelSave) {
    const result = modelSaveSchema.safeParse(raw)
    if (!result.success) throw invalid()
    const input = result.data
    const { scope, name, systemPrompt } = input
    const apiKey = this.credential(input)
    const saved = this.db.$client.transaction(() => {
      const catalog = this.list(scope)
      const previous = input.id ? requireProvider(catalog, input.id) : undefined
      const protocol = input.protocol ?? previous?.protocol ?? 'openai-chat'
      if (input.authorization && protocol !== 'openai-chat') throw invalid()
      const baseURL = validateConnection({ ...input, apiKey }, previous)
      for (const model of input.models) checkModelPath(protocol, model)
      // A different endpoint must not silently inherit the history of a previously selected service.
      // Existing conversations keep their old selection and require an explicit choice before sending.
      const id = previous?.baseURL === baseURL && (previous.protocol ?? 'openai-chat') === protocol ? previous.id : randomUUID()
      if (previous && catalog.defaultModel?.providerId === previous.id) catalog.defaultModel.providerId = id
      const provider: ModelProvider = {
        id, name, baseURL, systemPrompt, protocol,
        ...((input.authorization || (apiKey === undefined && previous?.authorized)) && { authorized: true as const }),
        ...(input.presetId && { presetId: input.presetId }),
        models: [...new Set(input.models)],
        hasKey: apiKey === undefined ? previous?.hasKey ?? false : apiKey !== null,
      }
      if (previous) catalog.providers[catalog.providers.indexOf(previous)] = provider
      else catalog.providers.push(provider)

      if (input.defaultModel) {
        catalog.defaultModel = { providerId: id, modelId: input.defaultModel }
        selected(catalog, catalog.defaultModel)
      } else if (!catalog.defaultModel || (catalog.defaultModel.providerId === id && !provider.models.includes(catalog.defaultModel.modelId))) {
        catalog.defaultModel = { providerId: id, modelId: provider.models[0]! }
      }
      if (apiKey !== undefined) {
        const secrets = this.credentials(scope)
        if (previous?.hasKey) secrets.remove(slot(previous))
        if (apiKey !== null) {
          if (!secrets.available) throw locked()
          secrets.put(slot(provider), apiKey)
        }
      }
      return this.persist(catalog)
    })()
    if (input.authorization) this.discardAuthorization(scope, input.authorization)
    return saved
  }

  remove({ scope, id }: { scope: string; id: string }) {
    return this.db.$client.transaction(() => {
      const catalog = this.list(scope)
      const provider = requireProvider(catalog, id)
      this.credentials(scope).remove(slot(provider))
      catalog.providers = catalog.providers.filter(entry => entry !== provider)
      if (catalog.defaultModel?.providerId === id) {
        const first = catalog.providers[0]
        catalog.defaultModel = first ? { providerId: first.id, modelId: first.models[0]! } : null
      }
      return this.persist(catalog)
    })()
  }

  setDefault({ scope, providerId, modelId }: ModelSelection & { scope: string }) {
    const catalog = this.list(scope)
    selected(catalog, { providerId, modelId })
    catalog.defaultModel = { providerId, modelId }
    return this.persist(catalog)
  }

  private connection(input: ModelConnection, provider?: ModelProvider) {
    const { scope, id } = input
    const previous = provider ?? (id ? requireProvider(this.list(scope), id) : undefined)
    const protocol = input.protocol ?? previous?.protocol ?? 'openai-chat'
    const supplied = this.credential({ ...input, protocol })
    const baseURL = validateConnection({ ...input, apiKey: supplied }, previous)
    if (supplied !== undefined || !previous?.hasKey)
      return { baseURL, protocol, apiKey: supplied ?? undefined }
    const secrets = this.credentials(scope)
    if (!secrets.available) throw locked()
    try {
      const apiKey = secrets.get(slot(previous))
      if (!apiKey) throw invalid()
      checkKey(apiKey)
      return { baseURL, apiKey, protocol }
    } catch {
      throw new ModelRequestError('无法解密 API Key，请重新输入。')
    }
  }

  discover(input: ModelConnection, signal?: AbortSignal) {
    return discoverModels(this.connection(input), signal)
  }

  test(input: ModelConnection & { modelId: string }, signal?: AbortSignal) {
    return testConnection(this.connection(input), input.modelId, signal)
  }

  /** Validate selection and open the bound credential before committing a chat turn. */
  prepare(scope: string, selection: ModelSelection, requiresTools = false) {
    const provider = selected(this.list(scope), selection)
    const metadata = this.metadata(provider).find(model => model.id === selection.modelId)
    if (requiresTools && metadata?.toolsUnsupported)
      throw new ModelRequestError('此模型不支持工具调用，请切换模型后再使用插件。')
    checkModelPath(provider.protocol, selection.modelId)
    const connection = { ...this.connection({ scope, baseURL: provider.baseURL }, provider), metadata }
    return <Progress extends object = never>(
      messages: { role: 'user' | 'assistant'; text: string }[], signal: AbortSignal, plugins?: readonly AgentPlugin<Progress>[], policy?: PluginPolicy,
    ) =>
      streamReply(connection, selection.modelId, provider.systemPrompt, messages, signal, metadata?.toolsUnsupported ? undefined : plugins, policy)
  }
}
