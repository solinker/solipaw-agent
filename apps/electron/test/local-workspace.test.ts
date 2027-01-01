import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createORPCClient } from '@orpc/client'
import { RPCLink } from '@orpc/client/message-port'
import type { ContractRouterClient } from '@orpc/contract'
import type { CoreContract } from '@solipaw/api/desktop'
import { createFingerprintDraft, CHROMIUM_KERNEL } from '@solipaw/contracts'
import { createCore } from '../src/core/core'

async function fixture(t: import('node:test').TestContext, expectedRequests = 0) {
  const oldOverride = process.env.SOLIPAW_BROWSER_EXECUTABLE
  delete process.env.SOLIPAW_BROWSER_EXECUTABLE
  t.after(() => { if (oldOverride !== undefined) process.env.SOLIPAW_BROWSER_EXECUTABLE = oldOverride })
  const dir = await mkdtemp(path.join(tmpdir(), 'solipaw-local-'))
  const key = randomBytes(32).toString('base64')
  let requests = 0
  const start = () => {
    const core = createCore({
      development: true, platform: 'darwin', arch: 'arm64', version: '0.0.0', dataDirectory: dir,
      serverOrigin: 'https://example.invalid', logsDirectory: path.join(dir, 'logs'), updateId: randomUUID(), localKey: key,
    }, {
      fetch: async () => { requests++; throw new Error('offline') },
      log() {}, notify() {}, revealPath() {}, openExternal() {},
    })
    const { port1, port2 } = new MessageChannel()
    core.connect(port1)
    const client = createORPCClient<ContractRouterClient<CoreContract>>(new RPCLink({ port: port2 }))
    port2.start()
    return { core, client, async close() { port1.close(); port2.close(); await core.close() } }
  }
  let running = start()
  t.after(async () => {
    await running.close()
    await rm(dir, { recursive: true, force: true })
    assert.equal(requests, expectedRequests)
  })
  return {
    dir, get core() { return running.core }, get client() { return running.client },
    async restart() { await running.close(); running = start() },
  }
}

test('guest profile, encrypted proxy and extension persist through restart, without any Web requests', async t => {
  const app = await fixture(t)
  const { client } = app
  assert.equal(await client.workspace.location(), 'local')
  await assert.rejects(client.workspace.select({ location: 'cloud' }), /请先登录/)
  const password = 'secret-testing-local-123'
  const proxy = await client.workspace.proxyPool.save({
    name: 'East', group: 'Test', connection: { kind: 'native', server: 'http://localhost:3131', username: 'user', password },
    upstreamId: null,
  })
  const folder = path.join(app.dir, 'demo')
  await mkdir(folder)
  await writeFile(path.join(folder, 'manifest.json'), JSON.stringify({ manifest_version: 3, version: '1.0', name: 'Fixture' }))
  const imported = await client.browsers.importExtensions({ paths: [folder] })
  assert.deepEqual(imported.failed, [])
  const extension = imported.added[0]!
  const id = randomUUID()
  const profile = {
    id, name: 'Store', revision: 1, kernel: 'm159', config: { os: 'windows' as const, seed: 'a'.repeat(64) },
    proxyPool: { kind: 'proxy' as const, id: proxy.id }, extensions: [extension],
  }
  const saved = await client.browsers.manage({ action: 'saveFingerprint', profile })
  assert.equal(saved.fingerprint?.profile.name, 'Store')
  assert.deepEqual(saved.fingerprint?.profile.sync, [])
  const label = await client.workspace.fingerprintLabels.save({ name: 'One', kind: 'tag', color: '#ABCDEF' })
  await client.workspace.fingerprintLabels.annotate({ ids: [id], tagIds: [label.id], remark: 'Updated' })
  await assert.rejects(client.browsers.manage({ action: 'saveFingerprint', profile }), /修改|变化|新版本|刷新/)
  await assert.rejects(client.workspace.proxyPool.remove({ ids: [proxy.id] }), /使用/)
  await assert.rejects(client.workspace.fingerprintExtensions.remove({ ids: [extension.id] }), /使用/)
  await app.restart()
  const { workspace, browsers } = app.client
  assert.equal((await workspace.proxyPool.list())[0]?.usedBy, 1)
  assert.equal((await workspace.fingerprintExtensions.list())[0]?.configs, 1)
  assert.equal((await workspace.fingerprints.options())[0]?.name, 'Store')
  assert.deepEqual((await workspace.fingerprintLabels.annotations({ ids: [id] }))[0]?.tagIds, [label.id])
  const refreshed = (await browsers.manage({ action: 'getFingerprint', id })).fingerprint!
  assert.equal(refreshed.profile.revision, 2)
  assert.equal(refreshed.profile.remark, 'Updated')
  assert.equal(refreshed.proxyPool?.kind, 'proxy')
  const db = await readFile(path.join(app.dir, 'core/browser.db'))
  assert.equal(db.includes(password), false)
  const resolved = await app.core.services.workspace.active.proxyPool.resolve({ kind: 'proxy', id: proxy.id })
  assert.equal(resolved.password, password)
  assert.equal((await browsers.clearExtensionCache()).removed, 1)
  const [installed] = await app.core.services.workspace.active.extensions.ensure([extension.id])
  assert.equal(JSON.parse(await readFile(path.join(installed!, 'manifest.json'), 'utf8')).name, 'Fixture')
  await browsers.manage({ action: 'deleteFingerprint', id })
  await workspace.fingerprintExtensions.remove({ ids: [extension.id] })
  assert.equal((await workspace.proxyPool.remove({ ids: [proxy.id] })).removed, 1)
  assert.deepEqual(await workspace.fingerprints.options(), [])
})

test('guest import, chain rollback, and encrypted subscription updates are atomic', async t => {
  const app = await fixture(t)
  const { proxyPool: proxies } = app.client.workspace
  const source = { name: 'Subscription', url: 'https://example.invalid/private-token-123', intervalMinutes: 60, autoRefresh: false, fetchVia: null }
  const first = { name: 'Tokyo', connection: { kind: 'native' as const, server: 'socks5://localhost:1234' } }
  const second = { name: 'Paris', connection: { kind: 'native' as const, server: 'http://localhost:2222' } }
  const result = await proxies.import({ group: 'Test', upstreamId: null, items: [first, second, second], source })
  assert.deepEqual(result, { added: 2, skipped: 1 })
  const [a, b] = await proxies.list()
  await proxies.chain({ ids: [a!.id], upstreamId: b!.id })
  await assert.rejects(proxies.chain({ ids: [b!.id], upstreamId: a!.id }), /循环/)
  assert.equal((await proxies.list()).find(row => row.id === b!.id)?.upstreamId, null)
  const [saved] = await proxies.sources.list()
  assert.equal(saved?.count, 2)
  const id = saved!.id
  assert.equal((await proxies.sources.match({ id, items: [first, second] })).missingIds.length, 0)
  const updated = await proxies.sources.apply({
    id, name: 'Imported', intervalMinutes: 60, autoRefresh: false, group: 'Test', fetchVia: null,
    selected: [{ ...first, entryId: (await proxies.list()).find(item => item.name === first.name)!.id }],
    upstreamId: null, missingIds: [], removeIds: [],
  })
  assert.equal(updated.updated, 1)
  await app.restart()
  assert.equal((await readFile(path.join(app.dir, 'core/browser.db'))).includes('private-token-123'), false)
  assert.equal((await app.client.workspace.proxyPool.sources.list())[0]?.name, 'Imported')
  assert.deepEqual(await app.client.workspace.proxyPool.sources.remove({ id }), { removed: 2, kept: 0 })
  assert.deepEqual(await app.client.workspace.proxyPool.list(), [])
})

test('offline drafts are editable with no kernel, never installed or launched as an executable', async t => {
  const app = await fixture(t)
  const { client } = app
  const { kernels } = await client.browsers.manage({ action: 'kernels' })
  const target = kernels?.find(row => row.milestone === CHROMIUM_KERNEL)
  assert.equal(target?.installed, false)
  assert.equal(target?.available, false)
  const { catalog } = await client.browsers.manage({ action: 'catalog', milestone: CHROMIUM_KERNEL })
  assert.equal(catalog?.kernel.revision, 'draft')
  assert.equal(catalog?.milestone, CHROMIUM_KERNEL)
  const profile = createFingerprintDraft(() => 'Local', catalog)
  assert.ok(profile.config.os)
  const { fingerprint } = await client.browsers.manage({ action: 'saveFingerprint', profile })
  assert.equal(fingerprint?.profile.id, profile.id)
  const edited = await client.browsers.manage({ action: 'saveFingerprint', profile: { ...profile, name: 'Local updated' } })
  assert.equal(edited.fingerprint?.profile.revision, 2)
  await assert.rejects(client.browsers.open({ id: profile.id }), /尚未安装浏览器内核/)
  await assert.rejects(client.browsers.manage({ action: 'catalog', milestone: 'm158' }), /登录|安装/)
  const installed = t.mock.method(app.core.services.kernel, 'unregistered', async () => false)
  const verify = t.mock.method(app.core.services.kernel, 'validate', async () => { throw new Error('真实内核不接受此配置') })
  await assert.rejects(client.browsers.manage({ action: 'saveFingerprint', profile: edited.fingerprint!.profile }), /真实内核不接受/)
  assert.equal(verify.mock.callCount(), 1)
  assert.equal(installed.mock.callCount(), 1)
})

test('a failed cloud save never changes the local library, and explicit selection survives refresh', async t => {
  const app = await fixture(t, 1)
  const { workspace, account } = app.core.services
  await app.client.account.state()
  await app.client.workspace.fingerprintLabels.save({ name: 'local', color: '#123456', kind: 'tag' })
  t.mock.method(account, 'accessToken', async () => 'fixture')
  workspace.setUser('42')
  assert.equal(await workspace.owner(), '42')
  assert.equal(await app.client.workspace.location(), 'cloud')
  await assert.rejects(app.client.workspace.fingerprintLabels.save({ name: 'remote', color: '#123456', kind: 'tag' }), /服务器暂时无法连接/)
  assert.equal(await app.client.workspace.location(), 'cloud')
  await app.client.workspace.select({ location: 'local' })
  assert.deepEqual((await app.client.workspace.fingerprintLabels.list()).map(row => row.name), ['local'])
  workspace.setUser('42')
  assert.equal(await workspace.owner(), 'local')
  workspace.setUser(null)
  workspace.setUser('88')
  assert.equal(await workspace.owner(), '88')
  workspace.setUser('42')
  assert.equal(await workspace.owner(), 'local')
  await app.client.workspace.signOut()
  assert.equal(await workspace.owner(), 'local')
  await assert.rejects(workspace.call('proxyPool.secrets', { ids: [randomUUID()] }), /未支持/)
})

test('lost cloud credentials never redirect an open form into the local library', async t => {
  const app = await fixture(t)
  await app.client.account.state()
  const { workspace } = app.core.services
  const controller = new AbortController()
  try {
    const changes = await app.client.workspace.changes(undefined, { signal: controller.signal })
    assert.equal((await changes.next()).value, 'local')
    workspace.setUser('42')
    assert.equal((await changes.next()).value, 'cloud')
    workspace.setUser(null)
    assert.equal((await changes.next()).value, 'cloud')
    await assert.rejects(app.client.workspace.fingerprintLabels.save({ name: 'remote', color: '#123456', kind: 'tag' }), /暂不可用/)
    await app.client.workspace.select({ location: 'local' })
    assert.equal((await changes.next()).value, 'local')
    assert.deepEqual(await app.client.workspace.fingerprintLabels.list(), [])
  } finally {
    controller.abort()
  }
})
