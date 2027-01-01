import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { call } from '@orpc/server'
import { browserPluginId, dataPluginId, fileMaxBytes, filePluginId } from '@solipaw/api/desktop'
import { TaskTable } from '@solipaw/task-data'
import { browserPlugin } from '../src/core/agent/browser'
import { dataChat } from '../src/core/agent/data'
import { DataViews } from '../src/core/agent/data-views'
import { DatasetRegistry } from '../src/core/agent/dataset-registry'
import { FileImports } from '../src/core/agent/files'
import { AgentHost } from '../src/core/agent/host'
import { ChatRuns } from '../src/core/ai/chat-runs'
import { LocalChats } from '../src/core/ai/conversations'
import { scopeOf } from '../src/core/ai/scope'
import type { CoreServices } from '../src/core/router/base'
import { chatRouter } from '../src/core/router/chat'
import { openLocalDatabase } from '../src/core/storage/db/database'
import { KeyValueRepository } from '../src/core/storage/repositories'

function fixture(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), 'solipaw-files-'))
  const { db } = openLocalDatabase(dir)
  const keyValues = new KeyValueRepository(db)
  const scope = scopeOf('local')
  const chats = new LocalChats(keyValues, scope)
  const views = new DataViews()
  const datasets: DatasetRegistry = new DatasetRegistry((...args) => host.catalog.allowed(...args), key => views.invalidate(key))
  const files = new FileImports(datasets)
  const browser = datasets.register(browserPluginId, 'read')
  const host: AgentHost = new AgentHost(keyValues, [
    browserPlugin, dataChat(datasets, views, () => host.catalog), files.plugin,
  ], (workspace, id) => datasets.revoke(workspace, id))
  const plugins = host.catalog
  const context = {
    files, datasets, plugins, keyValues, dataViews: views, chatRuns: new ChatRuns(host),
    workspace: { owner: async () => 'local' },
  } as unknown as CoreServices
  t.after(() => {
    datasets.clear()
    views.clear()
    db.$client.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const toggle = (enabled: boolean, id = filePluginId) => plugins.change({
    scope, revision: plugins.list(scope).revision, command: { action: 'toggle', id, enabled },
  })
  const input = () => ({
    scope, revision: plugins.list(scope).revision, format: 'csv' as const,
    content: Buffer.from('SecretHeader,Units\nPrivateItem,15').toString('base64'),
  })
  const write = (id?: string) => call(chatRouter.importFile, {
    ...input(), id, profileId: null, groupId: null, message: 'Review',
  }, { context })
  return { scope, host, browser, chats, context, toggle, input, write }
}

test('file imports are opt-in, independent of Pi and isolated from draft storage and future producer grants', async t => {
  const { context, input, write, toggle, chats, host, scope } = fixture(t)
  const old = input()
  await assert.rejects(write(), /权限/)
  await assert.rejects(call(chatRouter.previewFile, old, { context }), /权限/)
  toggle(true)
  await assert.rejects(call(chatRouter.previewFile, old, { context }), /权限/)
  const preview = await call(chatRouter.previewFile, input(), { context })
  assert.deepEqual(preview.table?.rows, [['PrivateItem', '15']])
  assert.equal(chats.list().drafts.length, 0)
  const { id, source } = await write()
  const second = await write(id)
  assert.equal(chats.get(id)?.message, 'Review')
  assert.equal(chats.history(id).messages.length, 0)
  assert.equal(host.plugins.some(p => p.manifest.id === filePluginId), false)
  assert.deepEqual(await call(chatRouter.fileSources, { scope, id }, { context }), [second.source, source])
  assert.deepEqual(await call(chatRouter.dataSources, { scope, id }, { context }), [])
  const stored = JSON.stringify(context.keyValues.entries('chat:'))
  for (const token of ['PrivateItem', 'SecretHeader', input().content, source.datasetId]) assert(!stored.includes(token))
  toggle(true, dataPluginId)
  const list = await call(chatRouter.dataSources, { scope, id }, { context })
  assert.equal(list.length, 2)
  assert.doesNotMatch(JSON.stringify(list), /PrivateItem|SecretHeader/)
  assert.throws(() => host.select({
    scope, id, profileId: null, groupId: null, message: 'Read', selection: { providerId: randomUUID(), modelId: 'fixture' },
    dataAccess: { revision: input().revision, datasetIds: [], currentPluginId: filePluginId },
  }), /失效/)
  toggle(false)
  assert.deepEqual(context.datasets.list({ scope, id }), [])
  toggle(true)
  assert.equal(await call(chatRouter.fileTable, { scope, id, datasetId: source.datasetId }, { context }), null)
})

test('file RPC cannot read or delete other producers, threads or workspaces', async t => {
  const { context, write, toggle, scope, browser } = fixture(t)
  toggle(true)
  const { id, source } = await write()
  const other = await write()
  const table = new TaskTable()
  table.append({ headers: ['Private'], rows: [['Browser']] })
  const web = browser.publish({ scope, id, replyId: randomUUID() }, table, false)
  const key = { scope, id, datasetId: source.datasetId }
  for (const foreign of [{ ...key, id: other.id }, { ...key, datasetId: web.datasetId }]) {
    assert.equal(await call(chatRouter.fileTable, foreign, { context }), null)
    assert.equal((await call(chatRouter.discardFile, foreign, { context })).removed, false)
  }
  await assert.rejects(call(chatRouter.fileTable, { ...key, scope: 'other' }, { context }), /工作空间/)
  assert.deepEqual((await call(chatRouter.fileTable, key, { context }))?.rows, [['PrivateItem', '15']])
  assert.deepEqual(await call(chatRouter.fileSources, { scope, id }, { context }), [source])
  assert.equal((await call(chatRouter.discardFile, key, { context })).removed, true)
  assert.deepEqual(context.datasets.list(key), [web])
})

test('invalid payloads, arbitrary paths and stale imports leave no partial draft or dataset', async t => {
  const { context, input, write, toggle, chats } = fixture(t)
  toggle(true)
  for (const value of [
    { ...input(), path: '/tmp/fixture' }, { ...input(), format: 'xls' },
    { ...input(), content: 'x'.repeat(Math.ceil(fileMaxBytes / 3) * 4 + 1) },
  ]) await assert.rejects(call(chatRouter.previewFile, value, { context }), { code: 'BAD_REQUEST' })
  await assert.rejects(call(chatRouter.previewFile, { ...input(), content: '????' }, { context }), /无效/)
  await assert.rejects(write(randomUUID()), /不存在/)
  const parse = context.files.plugin.parse.bind(context.files.plugin)
  for (const interrupt of [() => context.files.reset(), () => toggle(false)]) {
    context.files.plugin.parse = async (...args) => {
      const result = await parse(...args)
      interrupt()
      return result
    }
    await assert.rejects(write(), /权限/)
    assert.deepEqual(chats.list().drafts, [])
  }
})
