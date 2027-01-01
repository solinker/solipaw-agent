import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import { test } from 'node:test'
import { aiCatalogSchema, aiCatalogSignatureHeader } from '@solipaw/contracts/ai-catalog'
import { bundledAiCatalog } from '@solipaw/contracts/ai-catalog-seed'
import pg from 'pg'
import { loadMigrations, runMigrations } from '../src/services/migration-runner'
import { changeAiCatalog, publicAiCatalog, readAiCatalog } from '../src/services/ai-catalog'

const port = Number(process.env.SOLIPAW_CATALOG_TEST_PORT)

test('PostgreSQL catalog isolates drafts, serializes competing edits and signs immutable releases and rollbacks', { skip: !port }, async t => {
  assert(Number.isInteger(port) && port > 1024 && port <= 65535)
  const connectionString = 'postgresql://postgres:local-catalog-test@127.0.0.1:' + port + '/solipaw_catalog_check'
  await runMigrations(connectionString, await loadMigrations(), { log() {} })
  const pool = new pg.Pool({ connectionString })
  t.after(() => pool.end())
  const pair = generateKeyPairSync('ed25519')
  const secret = pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
  process.env.AI_CATALOG_SIGNING_KEY = secret
  const endpoint = (etag?: string) => publicAiCatalog(pool, new Request('https://catalog.example.test', {
    headers: etag ? { 'If-None-Match': etag } : {},
  }))
  const current = async () => {
    const response = await endpoint()
    const data = Buffer.from(await response.arrayBuffer())
    assert(verify(null, data, pair.publicKey, Buffer.from(response.headers.get(aiCatalogSignatureHeader)!, 'base64url')))
    const catalog = aiCatalogSchema.parse(JSON.parse(data.toString()))
    assert.equal(response.headers.get('etag'), '"catalog-' + catalog.revision + '"')
    return catalog
  }
  assert.deepEqual(await current(), bundledAiCatalog)
  const first = await readAiCatalog(pool)
  assert.equal(first.dirty, false)
  const { models, ...provider } = first.providers[0]!
  const save = { action: 'saveProvider', provider: { ...provider, name: 'Changed' }, token: first.token, create: false }
  const concurrent = await Promise.allSettled([changeAiCatalog(pool, 1, save), changeAiCatalog(pool, 2, save)])
  assert.equal(concurrent.filter(result => result.status === 'fulfilled').length, 1)
  await assert.rejects(changeAiCatalog(pool, 2, save), /已被其他管理员更新/)
  assert.equal((await endpoint('"catalog-1"')).status, 304)
  assert.deepEqual(await current(), bundledAiCatalog)
  let state = await readAiCatalog(pool)
  assert.equal(state.dirty, true)
  assert.deepEqual(state.changes.map(c => [c.name, c.kind]), [['Changed', 'updated']])
  const change = async (action: Record<string, unknown>) => {
    state = await changeAiCatalog(pool, 1, { ...action, token: state.token })
  }
  await assert.rejects(change({ ...save, provider: { ...provider, baseURL: 'https://user:secret@example.test' } }))
  await assert.rejects(change({ ...save, provider: { ...provider, apiKey: 'test' } }))
  await change({ action: 'saveModel', providerId: provider.id, model: { ...models[0], id: 'visible-test', order: 0 } })
  await change({ action: 'saveModel', providerId: provider.id, previousId: models[0].id, model: { ...models[0], enabled: false } })
  await change({ action: 'saveProvider', create: true, provider: { ...provider, id: 'hidden', enabled: false, baseURL: 'https://hidden.example.test' } })
  delete process.env.AI_CATALOG_SIGNING_KEY
  await assert.rejects(change({ action: 'publish', note: 'not signed' }), /签名密钥/)
  assert.equal((await readAiCatalog(pool)).releases.length, 1)
  process.env.AI_CATALOG_SIGNING_KEY = secret
  await change({ action: 'publish', note: 'release test' })
  const second = await current()
  assert.equal(second.revision, 2)
  assert.equal(second.providers[0].name, 'Changed')
  assert.equal(second.providers[0].models[0].id, 'visible-test')
  assert(!second.providers[0].models.some(m => m.id === models[0].id))
  assert(!second.providers.some(p => p.id === 'hidden'))
  assert.equal(state.dirty, false)
  await change({ action: 'deleteModel', providerId: provider.id, id: 'visible-test' })
  await change({ action: 'deleteProvider', id: provider.id })
  const drafts = state.providers
  await change({ action: 'rollback', revision: 1, note: 'restore' })
  assert.deepEqual(await current(), { ...bundledAiCatalog, revision: 3 })
  assert.equal(state.releases[0].rollbackFrom, 1)
  assert.deepEqual(state.providers, drafts)
  assert.equal(state.dirty, true)
  await change({ action: 'rollback', revision: 2, note: 'restore again' })
  assert.deepEqual(await current(), { ...second, revision: 4 })
  for (const [id, protocol, baseURL] of [
    ['openai', 'openai-responses', 'https://api.openai.com/v1'],
    ['gemini', 'google-generative-ai', 'https://generativelanguage.googleapis.com/v1beta'],
    ['anthropic', 'anthropic-messages', 'https://api.anthropic.com/v1'],
  ]) {
    const { models: entries, ...entry } = state.providers.find(p => p.id === id)!
    await change({ action: 'saveProvider', provider: { ...entry, protocol, baseURL }, create: false })
    await change({ action: 'saveModel', providerId: id, model: {
      ...entries[0], id: 'no-tools', toolsUnsupported: true, capabilities: ['vision'],
    } })
    assert.equal(state.changes.find(c => c.id === id)?.previousProtocol, 'openai-chat')
  }
  await change({ action: 'publish', note: 'native APIs' })
  const native = await current()
  assert.deepEqual(native.providers.filter(p => p.protocol !== 'openai-chat').map(p => p.protocol).sort(),
    ['anthropic-messages', 'google-generative-ai', 'openai-responses'])
  assert.equal(native.providers.find(p => p.id === 'gemini')!.models.find(m => m.id === 'no-tools')?.toolsUnsupported, true)
})
