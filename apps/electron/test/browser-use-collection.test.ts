import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { chromium } from 'playwright-core'
import { TaskTable } from '@solipaw/task-data'
import { browserPluginId, type BrowserProgress, type ChatMessage } from '@solipaw/api/desktop'
import { DatasetRegistry } from '../src/core/agent/dataset-registry'
import { browserChat } from '../src/core/agent/browser'
import { TableCollection } from '../src/core/agent/table-collection'
import { BrowserTask, type BrowserTasks } from '../src/core/agent/browser-task'

test('a stopped chat publishes the verified prefix once, even when collection returns after cleanup', async t => {
  let permitted = true
  const datasets = new DatasetRegistry(() => permitted)
  t.after(() => datasets.clear())
  const publisher = datasets.register(browserPluginId, 'read')
  for (const revoke of [false, true]) {
    const owner = { scope: 'test', id: randomUUID(), replyId: randomUUID() }
    const reply: ChatMessage = {
      id: owner.replyId, status: 'streaming', role: 'assistant', pluginIds: [browserPluginId], text: '', createdAt: Date.now(),
    }
    let collection!: TableCollection
    const tasks = {
      create(...args: Parameters<BrowserTasks['create']>) {
        collection = args[4]!.collection!
        return new BrowserTask(() => {}, async () => { throw new Error('Unexpected browser access') })
      },
    } as BrowserTasks
    const binding = browserChat(tasks, publisher).create({
      input: { scope: owner.scope, profileId: null, groupId: null, selection: { providerId: randomUUID(), modelId: 'fixture' } },
      reply, thread: owner.id, checkpoint() {}, cancel() {},
    })
    let resume!: () => void
    let late: string | undefined
    let reports = 0
    const run = collection.run({ pages: 2, columns: 1 }, async sink => {
      sink.append({ headers: ['Code'], rows: [['1']] })
      await new Promise<void>(resolve => { resume = resolve })
      late = sink.append({ headers: ['Code'], rows: [['2']] })
      return undefined
    }, () => true, () => { reports++ })
    binding.save!()
    assert.equal(reply.collection?.status, 'running')
    assert.equal(datasets.current(owner, browserPluginId), undefined)
    permitted = !revoke
    reply.status = 'stopped'
    binding.save!()
    assert.equal(reply.collection?.status, 'partial')
    assert.equal(reply.collection?.reason, 'interrupted')
    const source = datasets.current(owner, browserPluginId)
    if (revoke) assert.equal(source, undefined)
    else {
      assert(source?.partial)
      assert.deepEqual(datasets.read(owner, source.datasetId)?.rows, [['1']])
    }
    datasets.clear()
    permitted = true
    resume()
    await run
    binding.save!()
    assert.equal(late, 'interrupted')
    assert.equal(reports, 2, 'no late progress event after cancellation')
    assert.equal(datasets.current(owner, browserPluginId), undefined)
  }
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
const headless = { skip: !executablePath && process.env.SOLIPAW_TEST_BUNDLED !== '1', timeout: 30_000 }
const url = (n: number) => 'https://catalog.example.invalid/list/' + n

async function fixture(t: TestContext, mode: string) {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const visits: string[] = []
  await page.route('**/*', route => {
    if (!route.request().isNavigationRequest()) return route.abort()
    const here = route.request().url()
    visits.push(here)
    const n = Number(here.split('/').at(-1))
    const header = mode === 'schema' && n === 2 ? 'Zone' : 'Code'
    const next = mode === 'skip' && n === 2 ? n + 2 : n + 1
    return route.fulfill({ contentType: 'text/html', body: mode === 'redirect' && n === 2 ?
      '<script>location.replace("/unauthorized")</script>' :
      '<table><tr><th>' + header + '</th></tr><tr><td>Item-' + n + '</td></tr></table>' +
      '<a href="' + url(next) + '">Advance</a>' })
  })
  await page.goto(url(1))
  const controller = new AbortController()
  const ids = { scope: 'test', id: randomUUID(), replyId: randomUUID() }
  const datasets = new DatasetRegistry(() => true)
  const publisher = datasets.register(browserPluginId, 'read')
  const collection = new TableCollection((table, partial) => publisher.publish(ids, table, partial))
  const task = new BrowserTask(() => controller.abort(), async () => ({
    page, context: page.context(), lock: () => () => {}, valid: () => !page.isClosed(), release() {},
  }), name => !(mode === 'read' && name === 'browser_navigate'), () => assert.fail('Never record a collection click'),
  { startChat() {}, collection, record: true, readOnly: mode === 'recovery' })
  t.after(async () => { datasets.clear(); await task.close(); await browser.close() })
  const approvals: BrowserProgress[] = []
  let revoked = false
  await task.open(controller.signal, event => {
    if (event.phase === 'approval') {
      approvals.push(event)
      const input = { ...ids, action: 'approve' as const, requestId: event.requestId }
      if (!event.collectionOffer) {
        assert(!task.control({ ...input, grantCollection: true }))
        assert.equal(approvals.length, 1, 'do not silently fall back to a new action on divergence')
        assert(task.control(input))
      } else {
        assert(!task.control(input))
        assert(!task.control({ ...input, requestId: randomUUID(), grantCollection: true }))
        assert(!task.control({ ...input, grantCollection: true, trustReads: true }))
        assert(task.control({ ...input, grantCollection: true }))
      }
    }
    if (mode === 'revoke' && !revoked && event.collection?.pages === 2 && event.pagination) {
      revoked = true
      const revoke = { ...ids, action: 'revokeGrant' as const, requestId: event.pagination.id }
      assert(task.control(revoke))
      assert(!task.control(revoke))
    }
  })
  const first = await task.call('browser_snapshot', {})
  const next = first.match(/link "Advance" \[ref=(\w+)\]/)?.[1]
  assert(next)
  function data() {
    const source = datasets.current(ids, browserPluginId)
    if (!source) return null
    assert.equal(source.partial, collection.stats?.status === 'partial')
    return datasets.read(ids, source.datasetId)
  }
  return { task, collection, approvals, visits, next, data }
}

for (const mode of ['schema', 'skip', 'revoke', 'redirect']) {
  test('collection retains only the authorized prefix on ' + mode, headless, async t => {
    const { task, collection, visits, data, approvals, next } = await fixture(t, mode)
    const result = task.call('browser_collect', { pages: 5, next })
    if (mode === 'redirect') await assert.rejects(result, /最新页面快照/)
    else assert.doesNotMatch(await result, /Item-|https:|\[ref=/)
    const count = mode === 'schema' || mode === 'redirect' ? 1 : 2
    assert.equal(collection.stats?.status, 'partial')
    assert.equal(collection.stats?.pages, count)
    assert.equal(approvals.length, 2)
    assert.equal(visits.length, mode === 'redirect' ? 3 : 2)
    assert.deepEqual(data()?.rows, count === 1 ? [['Item-1']] : [['Item-1'], ['Item-2']])
    assert(!task.plugin.available('browser_snapshot'))
    assert(!task.plugin.available('browser_extract'))
    await assert.rejects(task.call('browser_collect', { pages: 1 }))
  })
}

test('read scope permits single-page local export but cannot acquire navigation', headless, async t => {
  const { task, approvals, visits, next, data } = await fixture(t, 'read')
  await assert.rejects(task.call('browser_collect', { pages: 101, next }))
  await assert.rejects(task.call('browser_collect', { pages: 2 }))
  await assert.rejects(task.call('browser_collect', { pages: 2, next }))
  assert.equal(approvals.length, 1)
  const result = await task.call('browser_collect', { pages: 1 })
  assert.equal(JSON.parse(result).status, 'complete')
  assert.deepEqual(data()?.rows, [['Item-1']])
  assert.deepEqual(visits, [url(1)])
})

test('recovery never offers or dispatches collection', headless, async t => {
  const { task, approvals, data } = await fixture(t, 'recovery')
  assert(!task.plugin.available('browser_collect'))
  await assert.rejects(task.call('browser_collect', { pages: 1 }))
  assert.equal(approvals.length, 1)
  assert.equal(data(), null)
})

test('join candidates are temporary siblings only, with no cell data and no active reply', () => {
  let now = 1_000
  const datasets = new DatasetRegistry(() => true, undefined, () => now)
  const publisher = datasets.register(browserPluginId, 'read')
  const left = { scope: 'current', id: randomUUID(), replyId: randomUUID() }
  const right = { ...left, replyId: randomUUID() }
  const table = new TaskTable()
  table.append({ headers: ['Private column'], rows: [['Secret cell']] })
  const { expiresAt } = publisher.publish(right, table, false)
  now += 50
  const primary = publisher.publish(left, table, false)
  publisher.publish({ ...left, id: randomUUID(), replyId: randomUUID() }, table, false)
  publisher.publish({ ...left, scope: 'other', replyId: randomUUID() }, table, false)
  assert.deepEqual(datasets.siblings(left, browserPluginId), [
    { replyId: right.replyId, rows: 1, columns: 1, updatedAt: 1000, expiresAt, ordinal: 1, partial: false },
  ])
  assert.deepEqual(datasets.siblings(left, browserPluginId, right.replyId), [])
  assert.deepEqual(datasets.siblings(left, browserPluginId, left.replyId), [])
  assert.deepEqual(datasets.siblings({ ...left, scope: 'other' }, browserPluginId), [])
  assert.deepEqual(datasets.siblings({ ...left, id: randomUUID() }, browserPluginId), [])
  now = expiresAt
  assert.deepEqual(datasets.siblings(left, browserPluginId), [])
  assert(datasets.read(left, primary.datasetId))
  assert.deepEqual(datasets.siblings(right, browserPluginId), [])
  datasets.clear()
})
