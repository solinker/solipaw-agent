import { z } from 'zod'

export const aiCatalogPath = '/api/public/ai/catalog'
export const aiCatalogLimit = 2 * 1024 * 1024
export const aiCatalogSignatureHeader = 'X-Solipaw-Catalog-Signature'
export const aiCatalogCategories = ['模型厂商', '聚合平台', '本地部署'] as const
export const aiProtocols = ['openai-chat', 'openai-responses', 'anthropic-messages', 'google-generative-ai'] as const
export const aiProtocolSchema = z.enum(aiProtocols)
export type AiProtocol = z.infer<typeof aiProtocolSchema>
export const protocolNames: Record<AiProtocol, string> = {
  'openai-chat': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
  'google-generative-ai': 'Google Gemini',
}
export const protocolExamples: Record<AiProtocol, string> = {
  'openai-chat': 'https://api.example.com/v1',
  'openai-responses': 'https://api.openai.com/v1',
  'anthropic-messages': 'https://api.anthropic.com/v1',
  'google-generative-ai': 'https://generativelanguage.googleapis.com/v1beta',
}
export const openRouterEndpoint = 'https://openrouter.ai/api/v1'
export const aiCapabilities = ['vision', 'reasoning', 'tools'] as const
const text = (length: number) => z.string().trim().max(length).regex(/^[^\p{Cc}]*$/u)
const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const modelId = text(256).min(1)
const order = z.int().min(0).max(999999)
const link = text(2048).refine(value => {
  const url = URL.parse(value)
  return url?.protocol === 'https:' && !url.username && !url.password && !/[\\\s]/.test(value)
}, '请填写有效的 HTTPS 地址')
const logo = z.string().max(22000).regex(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/)

export const aiModelSchema = z.strictObject({
  id: modelId, name: text(256).min(1), order, enabled: z.boolean(), recommended: z.boolean(),
  deprecated: z.boolean(), capabilities: z.array(z.enum(aiCapabilities)).max(3),
  // Unknown is different from an explicit negative, especially for custom models.
  toolsUnsupported: z.literal(true).optional(),
  contextWindow: z.int().positive().optional(), maxOutput: z.int().positive().optional(),
}).refine(m => !m.toolsUnsupported || !m.capabilities.includes('tools'), '工具能力不能同时启用和禁用')
  .refine(m => !m.contextWindow || !m.maxOutput || m.contextWindow >= m.maxOutput, '输出上限不能大于上下文长度')

export const aiProviderSchema = z.strictObject({
  id, name: text(100).min(1), nameEn: text(100), description: text(200), descriptionEn: text(200),
  keywords: text(500), category: z.enum(aiCatalogCategories), popular: z.boolean(), enabled: z.boolean(), order,
  protocol: aiProtocolSchema, requiresKey: z.boolean(),
  baseURL: text(2048).min(1), keyURL: link.optional(), siteURL: link.optional(), docsURL: link.optional(),
  icon: id.optional(), logo: logo.optional(),
  minVersion: z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/).optional(),
}).refine(item => {
  const url = URL.parse(item.baseURL)
  if (!url || url.username || url.password || /[\\\s?#]/.test(item.baseURL) ||
      url.href.replace(/\/+$/, '') !== item.baseURL) return false
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  return item.category === '本地部署' ? local && ['http:', 'https:'].includes(url.protocol)
    : !local && url.protocol === 'https:'
}, '云服务须使用 HTTPS，本地服务须使用回环地址，不可含凭据、查询参数或末尾斜杠。')

const provider = aiProviderSchema.safeExtend({ models: z.array(aiModelSchema).max(500) })
const distinct = (items: string[]) => new Set(items).size === items.length
export const aiDraftSchema = z.array(provider).max(250)
  .refine(rows => distinct(rows.map(item => item.id)) && distinct(rows.map(item => item.baseURL)), '服务商标识和接口地址不能重复')
  .refine(rows => rows.every(item => distinct(item.models.map(model => model.id))), '同一服务商的模型 ID 不能重复')

export const aiCatalogSchema = z.strictObject({
  schemaVersion: z.literal(1), revision: z.int().positive(),
  providers: aiDraftSchema.refine(items => items.every(item => item.enabled && item.models.every(m => m.enabled))),
})

const token = z.string().regex(/^[a-f0-9]{64}$/)
const action = { token }
export const aiCatalogAction = z.discriminatedUnion('action', [
  z.strictObject({ ...action, action: z.literal('saveProvider'), create: z.boolean(), provider: aiProviderSchema }),
  z.strictObject({ ...action, action: z.literal('deleteProvider'), id }),
  z.strictObject({ ...action, action: z.literal('saveModel'), providerId: id, previousId: modelId.optional(), model: aiModelSchema }),
  z.strictObject({ ...action, action: z.literal('deleteModel'), providerId: id, id: modelId }),
  z.strictObject({ ...action, action: z.literal('publish'), note: text(256).min(1) }),
  z.strictObject({ ...action, action: z.literal('rollback'), revision: z.int().positive(), note: text(256).min(1) }),
])

export type AiModel = z.infer<typeof aiModelSchema>
export type AiProvider = z.infer<typeof provider>
export type AiCatalog = z.infer<typeof aiCatalogSchema>
export type AiCatalogAction = z.infer<typeof aiCatalogAction>
export type AiCatalogAdmin = {
  token: string
  providers: AiProvider[]
  dirty: boolean
  changes: {
    id: string; name: string; kind: 'new' | 'updated' | 'removed'
    baseURL: string; previousURL?: string; keyURL?: string; protocol: AiProtocol; previousProtocol?: AiProtocol
  }[]
  releases: {
    revision: number; createdAt: string; adminId: number | null; note: string
    rollbackFrom: number | null; providers: number; models: number
  }[]
}

// Both URLs belong to Google's developer API. Never rewrite an operator's proxy or a custom host.
const geminiRoot = protocolExamples['google-generative-ai']
export function protocolEndpoint(baseURL: string, protocol: AiProtocol) {
  if (protocol === 'google-generative-ai' && baseURL === geminiRoot + '/openai') return geminiRoot
  if (protocol === 'openai-chat' && baseURL === geminiRoot) return geminiRoot + '/openai'
  return baseURL
}

// An empty capability list means the provider hasn't specified capabilities. Only supply hints for
// exact, known first-party model IDs. Explicitly declared capabilities always take precedence.
export function modelCapabilities(baseURL: string, model: AiModel): AiModel {
  if (model.capabilities.length || model.toolsUnsupported) return model
  if (baseURL === protocolExamples['openai-responses'] && /^gpt-(4\.1|5\.4)(-mini)?$/.test(model.id))
    return { ...model, capabilities: model.id.startsWith('gpt-5') ? ['vision', 'reasoning', 'tools'] : ['vision', 'tools'] }
  if ((baseURL === protocolExamples['anthropic-messages'] && /^claude-((sonnet|opus)-4-6|haiku-4-5)$/.test(model.id)) ||
      (protocolEndpoint(baseURL, 'google-generative-ai') === geminiRoot && /^gemini-(flash|pro|flash-lite)-latest$/.test(model.id)))
    return { ...model, capabilities: ['vision', 'reasoning', 'tools'] }
  if (baseURL === 'https://api.deepseek.com' && ['deepseek-flash', 'deepseek-v4-pro'].includes(model.id))
    return { ...model, capabilities: ['reasoning', 'tools'] }
  return model
}
