import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { aiCatalogLimit, aiCatalogPath, aiCatalogSignatureHeader } from '@solipaw/contracts/ai-catalog'
import { bundledAiCatalog } from '@solipaw/contracts/ai-catalog-seed'
import { ProviderDirectory } from '../src/core/ai/provider-directory'
import { openLocalDatabase } from '../src/core/storage/db/database'
import { KeyValueRepository } from '../src/core/storage/repositories'
import type { FetchLike } from '../src/core/sync/server-client'

const keys = generateKeyPairSync('ed25519')
const publicKey = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const origin = 'https://catalog.example.test'
const next = { ...bundledAiCatalog, revision: 7, providers: [
  { ...bundledAiCatalog.providers[0], minVersion: '1.0.0' }, bundledAiCatalog.providers[1],
] }

function response(data: unknown, bad = false) {
  const body = JSON.stringify(data)
  const signature = sign(null, Buffer.from(body), keys.privateKey).toString('base64url')
  return new Response(bad ? body + ' ' : body, { headers: { [aiCatalogSignatureHeader]: signature } })
}

test('directory is public, deduplicated, signed, version-filtered on read and cached independently of private models', async t => {
  const folder = mkdtempSync(path.join(tmpdir(), 'ai-directory-'))
  const { db } = openLocalDatabase(folder)
  t.after(() => { db.$client.close(); rmSync(folder, { recursive: true, force: true }) })
  const values = new KeyValueRepository(db)
  values.set('models:local', { private: 'untouched' })
  const calls: Request[] = []
  let serve = () => response(next)
  const fetcher: FetchLike = async (url, init) => { calls.push(new Request(url, init)); return serve() }
  const open = (version = '0.9.7', server = origin) => new ProviderDirectory(values, server, version, fetcher, publicKey)
  const first = open()
  assert.equal(first.current().source, 'bundled')
  const [updated] = await Promise.all([first.refresh(), first.refresh(true)])
  assert.equal(updated.catalog.providers.length, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, origin + aiCatalogPath)
  assert.equal(calls[0].credentials, 'omit')
  assert.equal(calls[0].redirect, 'error')
  assert.equal(calls[0].headers.has('authorization'), false)
  const upgraded = open('1.0.0')
  assert.equal(upgraded.current().catalog.providers.length, 2)
  assert.equal(open('1.0.0', 'https://another.example.test').current().source, 'bundled')
  await upgraded.refresh()
  assert.equal(calls.length, 1)
  serve = () => new Response(null, { status: 304 })
  assert.equal((await upgraded.refresh(true)).catalog.revision, 7)
  assert.equal(calls[1].headers.get('if-none-match'), '"catalog-7"')
  serve = () => { throw new Error('offline') }
  assert.equal((await upgraded.refresh(true)).status, 'offline')
  assert.equal(open().current().catalog.revision, 7)
  const entry = values.entries<{ checkedAt: number; body: string }>('public:ai-catalog:')[0]!
  values.set(entry.key, { ...entry.value, checkedAt: Date.now() - 6 * 60 * 60 * 1000 })
  const expired = open()
  const future = { ...next, revision: 8 }
  serve = () => response(future, true)
  assert.equal((await expired.refresh()).status, 'invalid')
  for (const bad of [
    () => response({ ...future, revision: 6 }),
    () => response({ ...future, schemaVersion: 2 }),
    () => response({ ...future, providers: [{ ...next.providers[0], protocol: 'script' }] }),
    () => response({ ...future, providers: [{ ...next.providers[0], baseURL: 'http://example.test' }] }),
    () => response({ ...future, providers: [{ ...next.providers[0], apiKey: 'bad' }] }),
    () => new Response(' '.repeat(aiCatalogLimit + 1)),
    () => new Response(JSON.stringify(future)),
  ]) {
    serve = bad
    const result = await expired.refresh(true)
    assert.equal(result.status, 'invalid')
    assert.equal(result.catalog.revision, 7)
    assert.equal(open().current().catalog.revision, 7)
  }
  values.set(entry.key, { ...entry.value, body: entry.value.body + ' ' })
  assert.equal(open().current().source, 'bundled')
  assert.deepEqual(values.get('models:local'), { private: 'untouched' })
  serve = () => response(future)
  assert.equal((await open().refresh()).catalog.revision, 8)
  const unsigned = new ProviderDirectory(values, origin, '1.0.0', fetcher, '')
  assert.equal((await unsigned.refresh(true)).status, 'unconfigured')
})
