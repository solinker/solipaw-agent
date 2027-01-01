import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modelSaveSchema } from '@solipaw/api/desktop'
import { canonicalBaseURL } from '../src/core/ai/transport'
import { filterPresets, nextProviderName, firstModel } from '../src/renderer/src/settings/lib/provider-presets'
import { bundledAiCatalog } from '@solipaw/contracts/ai-catalog-seed'

const providerPresets = bundledAiCatalog.providers

test('provider templates use distinct, canonical endpoints and valid chat model IDs', () => {
  assert.equal(new Set(providerPresets.map(item => item.id)).size, providerPresets.length)
  for (const preset of providerPresets) {
    const { name, baseURL, keyURL } = preset
    const models = preset.models.map(model => model.id)
    assert.equal(canonicalBaseURL(baseURL), baseURL)
    assert.deepEqual(firstModel(preset), models.slice(0, 1))
    assert.equal(new Set(models).size, models.length)
    if (preset.category === '本地部署') {
      assert.equal(new URL(baseURL).hostname, '127.0.0.1')
      assert.equal(models.length, 0)
      assert.equal(keyURL, undefined)
    } else {
      assert.equal(new URL(baseURL).protocol, 'https:')
      const link = new URL(keyURL!)
      assert.equal(link.protocol, 'https:')
      assert.equal(link.username + link.password, '')
      modelSaveSchema.parse({ scope: 'local', name, models, baseURL, systemPrompt: '' })
    }
    if (/\p{Script=Han}/u.test(name)) assert(preset.nameEn)
    if (/\p{Script=Han}/u.test(preset.description)) assert(preset.descriptionEn)
  }
})

test('directory filters on aliases, translated names, model IDs and host names without losing the category', () => {
  const find = (search: string) => filterPresets(providerPresets, '全部', search).map(item => item.id)
  assert(find('  ClauDE ').includes('anthropic'))
  assert(find('gpt 5.4 mini').includes('openai'))
  assert(find('豆包').includes('doubao'))
  assert(find('Alibaba Cloud').includes('qwen'))
  assert(find('moonshot.cn').includes('kimi'))
  assert.deepEqual(filterPresets(providerPresets, '本地部署', 'Qwen'), [])
  assert.deepEqual(filterPresets(providerPresets, '本地部署', 'lm studio').map(item => item.id), ['lmstudio'])
  assert.deepEqual(find('unlisted-provider'), [])
  assert.equal(nextProviderName('Kimi', [{ name: 'Kimi (2)' }, { name: 'Kimi' }]), 'Kimi (3)')
})
