import { aiCatalogCategories, protocolEndpoint, type AiProvider } from '@solipaw/contracts/ai-catalog'
import type { ModelProvider } from '@solipaw/api/desktop'

export const providerCategories = ['全部', ...aiCatalogCategories] as const
export type ProviderCategory = typeof providerCategories[number]
export type ProviderPreset = AiProvider

export function presetForProvider(presets: ProviderPreset[], provider: ModelProvider) {
  return presets.find(p => provider.presetId ? p.id === provider.presetId :
    protocolEndpoint(p.baseURL, provider.protocol ?? 'openai-chat') === provider.baseURL)
}

export function firstModel(preset?: ProviderPreset) {
  const models = preset?.models.filter(model => !model.deprecated) ?? []
  const model = models.find(model => model.recommended) ?? models[0]
  return model ? [model.id] : []
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[\s._-]/g, '')
}

export function filterPresets(presets: ProviderPreset[], category: ProviderCategory, search: string) {
  const term = normalize(search)
  return presets.filter(preset =>
    (category === '全部' || preset.category === category) &&
    [preset.id, preset.name, preset.nameEn, preset.description, preset.descriptionEn, preset.keywords, preset.baseURL,
      ...preset.models.flatMap(model => [model.id, model.name])].some(value => normalize(value).includes(term)))
}

export function nextProviderName(name: string, providers: { name: string }[]) {
  const existing = new Set(providers.map(provider => provider.name))
  let candidate = name
  for (let index = 2; existing.has(candidate); index++) candidate = name + ' (' + index + ')'
  return candidate
}
