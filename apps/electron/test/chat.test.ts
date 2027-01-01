import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { call } from '@orpc/server'
import type { ChatCommand, ChatSend } from '@solipaw/api/desktop'
import type { CoreServices } from '../src/core/router/base'
import { LocalChats, migrateChatPluginIds } from '../src/core/ai/conversations'
import { ChatRuns } from '../src/core/ai/chat-runs'
import { chatRouter } from '../src/core/router/chat'
import { openLocalDatabase } from '../src/core/storage/db/database'
import { KeyValueRepository } from '../src/core/storage/repositories'

test('conversation drafts and groups survive restarts and remain local to the active workspace', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'solipaw-chat-'))
  let { db } = openLocalDatabase(dir)
  t.after(() => {
    db.$client.close()
    rmSync(dir, { recursive: true, force: true })
  })
  let owner = 'local'
  const context = {
    chatRuns: new ChatRuns(),
    workspace: { owner: async () => owner },
    get keyValues() { return new KeyValueRepository(db) },
  } as unknown as CoreServices
  const list = () => call(chatRouter.list, undefined, { context })
  const { scope } = await list()
  const change = (command: ChatCommand) => call(chatRouter.change, { scope, command }, { context })
  const get = (id: string) => call(chatRouter.get, { scope, id }, { context })
  const { id: groupId } = await change({ action: 'createGroup', name: '  商品  ' })
  await assert.rejects(change({ action: 'createGroup', name: '商品' }), /名称已存在/)
  const { id } = await change({ action: 'saveDraft', groupId, message: '确认库存', profileId: null })
  const draft = await get(id)
  assert(draft)
  assert.equal(draft.groupId, groupId)
  assert.deepEqual(Object.keys(draft).sort(), ['groupId', 'id', 'message', 'profileId', 'title', 'updatedAt'])
  const key = 'chat:' + scope + ':draft:' + id
  context.keyValues.set(key, { ...draft, extra: 'unused' })
  assert.deepEqual(await get(id), draft)
  assert.equal('message' in (await list()).drafts[0]!, false)
  await change({ action: 'renameDraft', id, name: '库存清单' })
  assert.deepEqual(context.keyValues.get(key), { ...draft, title: '库存清单' })
  await change({ action: 'renameGroup', id: groupId, name: '日报' })
  db.$client.close()
  db = openLocalDatabase(dir).db
  assert.equal((await list()).groups[0]?.name, '日报')
  assert.equal((await get(id))?.title, '库存清单')
  assert.equal((await get(id))?.message, '确认库存')
  owner = 'other-account'
  assert.equal((await list()).drafts.length, 0)
  await assert.rejects(get(id), /切换工作空间/)
  await assert.rejects(change({ action: 'deleteDraft', id }), /切换工作空间/)
  owner = 'local'
  await change({ action: 'moveDraft', id, groupId: null })
  assert.equal((await get(id))?.groupId, null)
  await change({ action: 'moveDraft', id, groupId })
  await change({ action: 'deleteGroup', id: groupId })
  assert.equal((await get(id))?.groupId, null)
  assert.equal((await list()).drafts[0]?.groupId, null)
  await assert.rejects(change({ action: 'moveDraft', id, groupId }), /分组不存在/)
  await change({ action: 'deleteDraft', id })
  assert.equal(await get(id), null)
  assert.equal((await list()).drafts.length, 0)
  await assert.rejects(change({ action: 'saveDraft', id, profileId: null, groupId: null, message: 'x' }), /对话不存在/)
})

test('sending commits one exchange, continues after restart, and retries only the last reply', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'solipaw-turns-'))
  let { db } = openLocalDatabase(dir)
  t.after(() => {
    db.$client.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const prompts: unknown[] = []
  const chatRuns = new ChatRuns()
  let owner = 'local'
  let fail = false
  const context = {
    workspace: { owner: async () => owner }, chatRuns,
    models: { prepare: () => async function* (messages: unknown) {
      prompts.push(messages)
      if (fail) throw new Error('private upstream response')
      yield 'Answer '
      yield String(prompts.length)
    } },
    get keyValues() { return new KeyValueRepository(db) },
  } as unknown as CoreServices
  const { scope } = await call(chatRouter.list, undefined, { context })
  const selection = { providerId: randomUUID(), modelId: 'test' }
  const fields = { scope, groupId: null, profileId: randomUUID(), selection }
  const send = async (input: Partial<ChatSend>) => {
    const events = []
    for await (const event of await call(chatRouter.send, { ...fields, ...input }, { context })) events.push(event)
    return events
  }
  const { id } = await call(chatRouter.change, { scope, command: {
    action: 'saveDraft', groupId: null, profileId: null, message: 'Draft',
  } }, { context })
  const history = () => call(chatRouter.history, { scope, id }, { context })
  const invalid = { id, message: 'Invalid', extra: true }
  await assert.rejects(send(invalid), { code: 'BAD_REQUEST' })
  await assert.rejects(send({ message: 'Check', recover: true }), { code: 'BAD_REQUEST' })
  await assert.rejects(send({ id, retry: true, recover: true }), { code: 'BAD_REQUEST' })
  await assert.rejects(send({ id, message: 'Check', browserTarget: { kind: 'local', browser: 'chrome' } }), { code: 'BAD_REQUEST' })
  assert.deepEqual((await history()).messages, [])
  assert.deepEqual((await send({ id, message: 'First' })).map(event => event.type), ['start', 'delta', 'delta', 'finish'])
  assert.equal((await call(chatRouter.get, { scope, id }, { context }))?.message, '')
  db.$client.close()
  db = openLocalDatabase(dir).db
  assert.deepEqual((await history()).selection, selection)
  await send({ id, message: 'Next' })
  assert.deepEqual(prompts[1], [
    { role: 'user', text: 'First' }, { role: 'assistant', text: 'Answer 1' }, { role: 'user', text: 'Next' },
  ])
  const second = { ...selection, modelId: 'another' }
  await send({ id, retry: true, selection: second })
  assert.deepEqual(prompts[1], prompts[2])
  assert.deepEqual((await history()).messages.map(m => m.text), ['First', 'Answer 1', 'Next', 'Answer 3'])
  assert.deepEqual((await history()).selection, second)
  fail = true
  await send({ id, message: 'Interrupted' })
  const error = (await history()).messages.at(-1)!
  assert.equal(error.status, 'error')
  assert(!JSON.stringify(error).includes('private upstream'))
  fail = false
  await send({ id, message: 'Success' })
  assert(!JSON.stringify(prompts.at(-1)).includes('Interrupted'))
  owner = 'other'
  await assert.rejects(send({ id, message: 'Foreign' }), /切换工作空间/)
  await assert.rejects(history(), /切换工作空间/)
  assert.equal(prompts.length, 5)
  owner = 'local'
  await call(chatRouter.change, { scope, command: { action: 'deleteDraft', id } }, { context })
  assert.deepEqual(context.keyValues.entries('chat:' + scope + ':'), [])
})

test('a stopped, disconnected or deleted turn cannot keep generating or resurrect a conversation', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'solipaw-stop-'))
  const { db } = openLocalDatabase(dir)
  t.after(() => {
    db.$client.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const signals: AbortSignal[] = []
  const port = new AbortController()
  const context = {
    workspace: { owner: async () => 'local' }, chatRuns: new ChatRuns(), portSignal: port.signal,
    models: { prepare: () => async function* (_messages: unknown, signal: AbortSignal) {
      signals.push(signal)
      yield 'partial'
      yield 'ignore'
    } },
    keyValues: new KeyValueRepository(db),
  } as unknown as CoreServices
  const { scope } = await call(chatRouter.list, undefined, { context })
  const selection = { providerId: randomUUID(), modelId: 'local' }
  const start = async (id?: string) => {
    const stream = await call(chatRouter.send, {
      scope, id, selection, groupId: null, profileId: null, message: 'Test',
    }, { context })
    const first = await stream.next()
    assert(!first.done && first.value.type === 'start')
    const part = await stream.next()
    assert(!part.done && part.value.type === 'delta')
    return { stream, thread: { scope, id: first.value.id } }
  }
  const { stream, thread } = await start()
  await assert.rejects(start(thread.id), /仍在生成/)
  assert.equal((await call(chatRouter.stop, thread, { context })).stopped, true)
  assert(signals[0].aborted)
  const finish = await stream.next()
  assert(!finish.done && finish.value.type === 'finish')
  const history = await call(chatRouter.history, thread, { context })
  assert.deepEqual(history.messages.map(m => m.text), ['Test', 'partial'])
  assert.equal(history.messages.at(-1)!.status, 'stopped')
  const next = await start(thread.id)
  await call(chatRouter.change, { scope, command: { action: 'deleteDraft', id: thread.id } }, { context })
  assert(signals[1].aborted)
  await next.stream.next()
  assert.deepEqual(context.keyValues.entries('chat:' + scope + ':'), [])
  const final = await start()
  port.abort()
  assert(signals[2].aborted)
  const stopped = await call(chatRouter.history, final.thread, { context })
  assert.equal(stopped.messages.at(-1)!.status, 'stopped')
  await final.stream.return?.()
})

test('after a restart a pending browser side effect remains uncertain and cannot be replayed', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'solipaw-unverified-'))
  let { db } = openLocalDatabase(dir)
  t.after(() => { db.$client.close(); rmSync(dir, { recursive: true, force: true }) })
  const chats = new LocalChats(new KeyValueRepository(db), 'scope')
  const fields = { scope: 'scope', profileId: null, groupId: null, selection: { providerId: randomUUID(), modelId: 'test' } }
  const turn = chats.begin({ ...fields, message: 'Update assignment' })
  turn.reply.pluginIds = ['solipaw.browser']
  turn.reply.browserKey = 'builtin'
  turn.reply.browserCheckpoint = { actions: 1, observations: 1, unchanged: 0, uncertain: 0, blocked: 0, outcome: 'pending' }
  turn.checkpoint()
  db.$client.close()
  db = openLocalDatabase(dir).db
  const restored = new LocalChats(new KeyValueRepository(db), 'scope')
  for (let i = 0; i < 2; i++) {
    const last = restored.history(turn.id).messages.at(-1)!
    assert.equal(last.status, 'stopped')
    assert.equal(last.browserCheckpoint?.outcome, 'uncertain')
    assert.equal(last.browserCheckpoint?.uncertain, 1)
  }
  assert.throws(() => restored.begin({ ...fields, id: turn.id, retry: true }), /不能自动重放/)
})

test('the one-time browser history upgrade preserves no-replay protection and leaves unrelated text alone', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'solipaw-plugin-history-'))
  const { db } = openLocalDatabase(dir)
  t.after(() => { db.$client.close(); rmSync(dir, { recursive: true, force: true }) })
  const store = new KeyValueRepository(db)
  const key = 'chat:scope:messages:thread:000000000001'
  const reply = { role: 'assistant', text: 'browserAgent', browserKey: 'builtin' }
  store.set(key, { ...reply, browserAgent: true })
  store.set('chat:scope:draft:thread', { message: 'browserAgent' })
  migrateChatPluginIds(db, store)
  assert.deepEqual(store.get(key), { ...reply, pluginIds: ['solipaw.browser'] })
  assert.deepEqual(store.get('chat:scope:draft:thread'), { message: 'browserAgent' })
  store.set(key, { ...reply, pluginIds: ['test.other'] })
  migrateChatPluginIds(db, store)
  assert.deepEqual(store.get(key), { ...reply, pluginIds: ['test.other'] })
})
