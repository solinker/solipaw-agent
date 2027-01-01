import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { call } from '@orpc/server'
import { browserPluginId, dataPluginId, filePluginId, type ChatSend, type PluginCommand } from '@solipaw/api/desktop'
import { TaskTable } from '@solipaw/task-data'
import { browserPlugin } from '../src/core/agent/browser'
import { dataChat } from '../src/core/agent/data'
import { FileImports } from '../src/core/agent/files'
import { DataViews } from '../src/core/agent/data-views'
import { AgentHost, type ChatPlugin } from '../src/core/agent/host'
import { DatasetRegistry } from '../src/core/agent/dataset-registry'
import { ChatRuns } from '../src/core/ai/chat-runs'
import { LocalChats } from '../src/core/ai/conversations'
import { scopeOf } from '../src/core/ai/scope'
import type { CoreServices } from '../src/core/router/base'
import { chatRouter } from '../src/core/router/chat'
import { openLocalDatabase } from '../src/core/storage/db/database'
import { KeyValueRepository } from '../src/core/storage/repositories'

const inventory = 'test.inventory'

// A second producer with its own permission. No browser collection or database dependency.
function inventoryPlugin(datasets: DatasetRegistry): ChatPlugin {
  const publisher = datasets.register(inventory, 'stock')
  const tool = {
    name: 'inventory_load', label: 'Inventory', description: 'Get inventory', parameters: { type: 'object', properties: {} },
  }
  return {
    manifest: {
      id: inventory, name: 'Inventory', format: 1, author: 'Fixture', version: '1.0.0', description: 'Supply inventory',
      capabilities: [{ id: 'stock', name: 'Stock', description: 'Read stock levels', required: false }],
    },
    enabled: true, permissions: ['stock'],
    permission: name => name === tool.name ? 'stock' : undefined,
    create({ input, thread, reply }) {
      return { plugin: {
        id: inventory,
        async entryTools() { return [tool] },
        async open() {
          return { tools: [{
            ...tool,
            async execute() {
              const table = new TaskTable()
              table.append({ headers: ['Item', 'Units'], rows: [['private-value', '3'], ['other', '8']] })
              publisher.publish({ scope: input.scope, id: thread, replyId: reply.id }, table, true)
              return { content: [{ type: 'text', text: 'Loaded' }], details: undefined }
            },
          }] }
        },
      } }
    },
  }
}

function fixture(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), 'solipaw-data-'))
  const { db } = openLocalDatabase(dir)
  const keyValues = new KeyValueRepository(db)
  const scope = scopeOf('local')
  const chats = new LocalChats(keyValues, scope)
  let now = Date.now()
  const views = new DataViews()
  const datasets: DatasetRegistry = new DatasetRegistry((...args) => host.catalog.allowed(...args),
    datasetId => views.invalidate(datasetId), () => now)
  t.after(() => {
    datasets.clear()
    views.clear()
    db.$client.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const browser = datasets.register(browserPluginId, 'read')
  const files = new FileImports(datasets)
  const host: AgentHost = new AgentHost(keyValues, [
    { ...browserPlugin, permission: () => undefined, create() { throw new Error('Unexpected browser access') } },
    inventoryPlugin(datasets), files.plugin,
    dataChat(datasets, views, () => host.catalog),
  ], (workspace, id) => datasets.revoke(workspace, id))
  const plugins = host.catalog
  const context = {
    keyValues, plugins, datasets, files, dataViews: views, chatRuns: new ChatRuns(host, (workspace, thread) => datasets.clear(workspace, thread)),
    workspace: { owner: async () => 'local' },
  } as unknown as CoreServices
  const fields = { scope, selection: { providerId: randomUUID(), modelId: 'fixture' }, groupId: null, profileId: null }
  const source = chats.begin({ ...fields, message: 'Collect' })
  const table = new TaskTable()
  table.append({ headers: ['Label'], rows: [['private-value'], ['second']] })
  source.reply.collection = { ...table.stats, requested: 1, status: 'complete' }
  source.reply.status = 'complete'
  source.checkpoint()
  const owner = { scope, id: source.id, replyId: source.reply.id }
  const { datasetId } = browser.publish(owner, table, false)
  const input = (datasetIds = [datasetId], currentPluginId?: string) => ({
    ...fields, id: source.id, message: 'Filter',
    dataAccess: { revision: plugins.list(scope).revision, datasetIds, currentPluginId },
  })
  function change(command: PluginCommand) {
    plugins.change({ scope, revision: plugins.list(scope).revision, command })
  }
  function enable() {
    change({ action: 'toggle', id: dataPluginId, enabled: true })
    change({ action: 'grant', id: dataPluginId, permissions: ['read', 'analyze'] })
  }
  function start(request = input()) {
    const selected = host.select(request)
    const { reply, checkpoint } = chats.begin(request)
    const create = (id: string) => selected.find(item => item.manifest.id === id)!.create({
      input: request, thread: owner.id, reply, checkpoint, cancel() {},
    })
    const binding = create(dataPluginId)
    const signal = new AbortController().signal
    const target = { ...owner, replyId: reply.id }
    async function publishInventory() {
      const { plugin } = create(inventory)
      const { tools } = await plugin.open(signal, () => {}, { vision: false })
      await tools[0].execute(randomUUID(), {}, signal)
      return datasets.current(target, inventory)!
    }
    async function open() {
      const { tools } = await binding.plugin.open(signal, () => {}, { vision: false })
      return async (name: string, args: object = {}) => {
        const result = await tools.find(tool => tool.name === name)!.execute(randomUUID(), args, signal)
        const content = result.content[0]
        assert.equal(content.type, 'text')
        assert.doesNotMatch(content.text, /private-value|test\.inventory|solipaw\.browser/)
        assert(!content.text.includes(datasetId))
        return JSON.parse(content.text)
      }
    }
    async function finish(status: 'complete' | 'error' | 'stopped') {
      if (status === 'complete') await binding.plugin.verifyFinal?.()
      await binding.plugin.close?.()
      reply.status = status
      binding.save?.()
      checkpoint()
    }
    return { binding, target, reply, open, finish, publishInventory, publishBrowser: () => browser.publish(target, table, false) }
  }
  async function analyze(request = input()) {
    const turn = start(request)
    const run = await turn.open()
    const list = await run('data_list')
    assert.equal(list.tables.length, 1)
    await run('data_filter', { table: list.tables[0].id, search: 'private' })
    assert.equal(turn.binding.plugin.available?.('data_export'), false)
    return turn
  }
  return { input, enable, change, host, chats, owner, datasetId, context, start, analyze, browser, table, expire: () => { now += 30 * 60_000 } }
}

test('data selection rejects stale grants, foreign sources and expired inputs before the turn begins', async t => {
  const { input, enable, host, owner, datasetId, context, expire } = fixture(t)
  const old = input()
  assert.throws(() => host.select(old), /启用/)
  enable()
  assert.throws(() => host.select(old), /失效/)
  assert.equal(host.select({ ...input(), dataAccess: undefined }).some(p => p.manifest.id === dataPluginId), false)
  assert.throws(() => host.select({ ...input(), id: randomUUID() }), /失效/)
  assert.throws(() => host.select(input([owner.replyId])), /失效/)
  assert.throws(() => host.select(input([datasetId, datasetId])), /失效/)
  assert.throws(() => host.select(input([])), /失效/)
  const { scope, id } = owner
  const sources = await call(chatRouter.dataSources, { scope, id }, { context })
  assert.deepEqual(sources.map(s => s.datasetId), [datasetId])
  assert.doesNotMatch(JSON.stringify(sources), /private-value|Label|replyId/)
  await assert.rejects(call(chatRouter.dataSources, { scope: 'other', id }, { context }), /工作空间/)
  expire()
  assert.throws(() => host.select(input()), /失效/)
})

test('desktop contract rejects replay and invalid sets of authorized sources', async t => {
  const { input, context, datasetId } = fixture(t)
  const request = input()
  const invalid: ChatSend[] = [
    { ...request, retry: true, message: undefined }, { ...request, recover: true }, { ...request, id: undefined },
    input([]), input([datasetId, datasetId]), input(Array.from({ length: 8 }, () => randomUUID()), inventory),
  ]
  for (const value of invalid)
    await assert.rejects(call(chatRouter.send, value, { context }), { code: 'BAD_REQUEST' })
})

test('analysis-only preview is isolated, excludes raw rows from history and expires with its source', async t => {
  const { enable, analyze, context, chats, datasetId, expire } = fixture(t)
  enable()
  const { target, reply, finish } = await analyze()
  assert.equal(reply.dataResult, undefined)
  assert.equal(await call(chatRouter.dataView, target, { context }), null)
  await finish('complete')
  assert.deepEqual(reply.dataResult, { kind: 'rows', rows: 1, columns: 1, exportReady: false, partial: false })
  const history = JSON.stringify(chats.history(target.id))
  assert.doesNotMatch(history, /private-value|dataAccess/)
  assert(!history.includes(datasetId))
  assert.equal(await call(chatRouter.dataView, { ...target, id: randomUUID() }, { context }), null)
  assert.deepEqual((await call(chatRouter.dataView, target, { context }))?.rows, [['private-value']])
  expire()
  assert.equal(await call(chatRouter.dataView, target, { context }), null)
})

test('a cleared source blocks final verification, and failed or stopped turns publish no result', async t => {
  for (const status of ['error', 'stopped'] as const) {
    const { enable, analyze, context, owner } = fixture(t)
    enable()
    const { binding, target, reply, finish } = await analyze()
    if (status === 'error') {
      await call(chatRouter.discardTable, owner, { context })
      await assert.rejects(binding.plugin.verifyFinal!(), /失效/)
    }
    await finish(status)
    assert.equal(reply.dataResult, undefined)
    assert.equal(await call(chatRouter.dataView, target, { context }), null)
  }
})

test('current access is bound to one registered producer and the exact turn, never all new or previous tables', async t => {
  const { input, start, host, change, enable } = fixture(t)
  enable()
  assert.throws(() => host.select(input([], 'test.unknown')), /失效/)
  assert.throws(() => host.select(input([], dataPluginId)), /失效/)
  const turn = start(input([], inventory))
  assert.equal(turn.binding.plugin.available?.('data_list'), false)
  turn.publishBrowser()
  assert.equal(turn.binding.plugin.available?.('data_list'), false)
  const source = await turn.publishInventory()
  assert.equal(turn.reply.collection, undefined)
  const run = await turn.open()
  const list = await run('data_list')
  assert.equal(list.tables.length, 1)
  assert.equal(list.tables[0].ordinal, source.ordinal)
  assert.equal(list.tables[0].partial, true)
  assert.equal(turn.binding.plugin.available?.('data_join'), false)
  assert(!JSON.stringify(list).includes(source.datasetId))
  await turn.finish('complete')
  const next = start(input([], inventory))
  assert.equal(next.binding.plugin.available?.('data_list'), false)
  await next.finish('stopped')
  change({ action: 'grant', id: inventory, permissions: [] })
  assert.throws(() => host.select(input([], inventory)), /失效/)
})

test('a same-turn alias cannot follow a replacement from the same producer', async t => {
  const { enable, input, start, context } = fixture(t)
  enable()
  const turn = start(input([], inventory))
  const first = await turn.publishInventory()
  assert.equal(turn.binding.plugin.available?.('data_list'), true)
  assert(context.datasets.discard(turn.target, first.datasetId))
  const second = await turn.publishInventory()
  assert.notEqual(second.datasetId, first.datasetId)
  assert.equal(turn.binding.plugin.available?.('data_list'), false)
  await turn.finish('stopped')
})

test('mixed joins expire selectively, non-browser sources remain usable without a browser and obey their own permission', async t => {
  const { input, start, host, enable, change, analyze, owner, datasetId, context } = fixture(t)
  enable()
  const mixed = start(input([datasetId], inventory))
  const run = await mixed.open()
  assert.equal((await run('data_list')).tables.length, 1)
  const source = await mixed.publishInventory()
  const { tables } = await run('data_list')
  assert.equal(tables.length, 2)
  await run('data_join', { left: tables[0].id, right: tables[1].id, kind: 'inner', leftColumn: 0, rightColumn: 0 })
  await mixed.finish('complete')
  assert.equal(mixed.reply.dataResult?.partial, true)
  const read = (turn: typeof mixed) => call(chatRouter.dataView, turn.target, { context })
  assert.deepEqual((await read(mixed))?.rows, [['private-value', 'private-value', '3']])
  const stock = () => input([source.datasetId])
  const first = await analyze(stock())
  await first.finish('complete')
  change({ action: 'toggle', id: browserPluginId, enabled: false })
  assert.equal(await read(mixed), null)
  assert.deepEqual((await read(first))?.rows, [['private-value', '3']])
  const { scope, id } = owner
  assert.deepEqual(await call(chatRouter.dataSources, { scope, id }, { context }), [source])
  assert.throws(() => host.select(input()), /失效/)
  const second = await analyze(stock())
  await second.finish('complete')
  assert.deepEqual((await read(second))?.rows, [['private-value', '3']])
  const running = await analyze(stock())
  change({ action: 'grant', id: inventory, permissions: [] })
  await assert.rejects(running.binding.plugin.verifyFinal!(), /失效/)
  await running.finish('error')
  assert.equal(await read(second), null)
  assert.equal(await read(first), null)
  assert.deepEqual(await call(chatRouter.dataSources, { scope, id }, { context }), [])
  assert.throws(() => host.select(stock()), /失效/)
})

test('deleting a chat clears all producers in that chat, stopping the workspace clears remaining sources', async t => {
  const { enable, start, input, context, owner, datasetId, chats, browser, table } = fixture(t)
  const { scope, id } = owner
  const { datasets } = context
  enable()
  const turn = start(input([], inventory))
  const stock = await turn.publishInventory()
  const run = await turn.open()
  const list = await run('data_list')
  await run('data_filter', { table: list.tables[0].id, search: 'other' })
  await turn.finish('complete')
  assert(context.dataViews.read(turn.target, datasets, context.plugins))
  const other = chats.begin({ ...input(), id: undefined, dataAccess: undefined })
  const remaining = browser.publish({ scope, id: other.id, replyId: other.reply.id }, table, false)
  assert.equal(datasets.list(owner).length, 2)
  await call(chatRouter.change, { scope, command: { action: 'deleteDraft', id } }, { context })
  assert.equal(datasets.metadata(owner, stock.datasetId), undefined)
  assert.equal(datasets.metadata(owner, datasetId), undefined)
  assert.equal(context.dataViews.read(turn.target, datasets, context.plugins), null)
  const thread = { scope, id: other.id }
  assert.deepEqual(datasets.list(thread), [remaining])
  context.chatRuns.stopAll()
  assert.deepEqual(datasets.list(thread), [])
})

test('a browser table joins with a locally imported file and clearing the file retires only dependent results', async t => {
  const { context, enable, change, input, start, datasetId, owner } = fixture(t)
  enable()
  change({ action: 'toggle', id: filePluginId, enabled: true })
  const { scope, id } = owner
  const { source } = await call(chatRouter.importFile, {
    scope, id, message: '', groupId: null, profileId: null, format: 'json',
    content: Buffer.from('[{"Item":"private-value","Units":17}]').toString('base64'),
    revision: context.plugins.list(scope).revision,
  }, { context })
  const task = start(input([datasetId, source.datasetId]))
  const run = await task.open()
  const { tables } = await run('data_list')
  assert.equal(tables.length, 2)
  await run('data_join', { left: tables[0].id, right: tables[1].id, kind: 'inner', leftColumn: 0, rightColumn: 0 })
  await task.finish('complete')
  const view = () => call(chatRouter.dataView, task.target, { context })
  assert.deepEqual((await view())?.rows, [['private-value', 'private-value', '17']])
  await call(chatRouter.discardFile, { scope, id, datasetId: source.datasetId }, { context })
  assert.equal(await view(), null)
  assert.deepEqual(context.datasets.list(owner).map(row => row.datasetId), [datasetId])
})
