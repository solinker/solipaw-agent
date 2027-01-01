import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import type { BrowserControl, BrowserProgress } from '@solipaw/api/desktop'
import type { FingerprintBrowsers } from '../src/core/browsers/fingerprint-browsers'
import { BrowserMirror } from '../src/core/browsers/mirror'
import { BrowserTasks } from '../src/core/agent/browser-task'
import { runPi } from '@solipaw/agent-core'

function fixture(count = 1) {
  const pages = Array.from({ length: count }, () => {
    let closed = false
    const page = Object.assign(new EventEmitter(), {
      url: () => 'https://example.invalid/private?session=private',
      context: () => context,
      bringToFront: async () => {},
      isClosed: () => closed,
      close: () => { closed = true; page.emit('close') },
    })
    return page
  })
  const context = { pages: () => pages }
  const browsers = { agentContext: async () => context, mirrorContext: () => context } as unknown as FingerprintBrowsers
  const tasks = new BrowserTasks(() => browsers, new BrowserMirror({ context: () => undefined }))
  const profile = randomUUID()
  const start = (onProgress?: (state: BrowserProgress) => void) => {
    const controller = new AbortController()
    const task = tasks.create('local', randomUUID(), profile, () => controller.abort())
    const steps: BrowserProgress[] = []
    const open = () => task.open(controller.signal, state => { steps.push(state); onProgress?.(state) })
    const control = (action: BrowserControl['action'], requestId?: string, pageId?: string) =>
      task.control({ action, requestId, pageId, id: randomUUID(), scope: 'local', replyId: randomUUID() })
    return { task, controller, steps, control, open }
  }
  return { pages, start }
}

test('choosing a tab is scoped to a one-use request; losing all candidates releases the browser', async () => {
  const { pages, start } = fixture(2)
  let selected!: (state: BrowserProgress) => void
  const selection = new Promise<BrowserProgress>(resolve => { selected = resolve })
  const first = start(state => { if (state.phase === 'selecting') selected(state) })
  const choosing = first.open()
  const event = await Promise.race([selection, choosing.then(() => assert.fail('Expected tab selection'))])
  assert.equal(event.tabs?.length, 2)
  assert(!JSON.stringify(event).includes('private'))
  assert.equal(first.control('select', randomUUID(), event.tabs![0].id), false)
  const competing = start()
  await assert.rejects(competing.open(), /其他任务/)
  await competing.task.close()
  pages.forEach(page => page.close())
  await assert.rejects(choosing, /页面已关闭/)
  await first.task.close()
  const next = start()
  await assert.rejects(next.open(), /页面已关闭/)
  await next.task.close()
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
test('read permission is local to one page, ends on navigation and takeover, and cannot authorize writes', {
  skip: !executablePath, timeout: 30_000,
}, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const context = page.context()
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<button>Save</button>' }))
  await page.goto('https://fixture.invalid/first')
  const browsers = { agentContext: async () => context, mirrorContext: () => context } as unknown as FingerprintBrowsers
  const tasks = new BrowserTasks(() => browsers, new BrowserMirror({ context: () => undefined }))
  const abort = new AbortController()
  const id = randomUUID()
  const replyId = randomUUID()
  const scope = 'local'
  const task = tasks.create(scope, id, randomUUID(), () => abort.abort(), { record: true, readOnly: true })
  t.after(() => task.close())
  let approvals = 0
  await task.open(abort.signal, step => {
    if (step.phase !== 'approval') return
    approvals++
    assert(step.canTrustReads)
    assert(task.control({ id, replyId, scope, requestId: step.requestId, action: 'approve', trustReads: true }))
  })
  await task.call('browser_snapshot', {})
  await task.call('browser_snapshot', {})
  await assert.rejects(task.call('browser_click', { target: 'e1' }))
  assert.equal(task.plugin.available('browser_navigate'), false)
  assert.equal(approvals, 1)
  await page.goto('https://fixture.invalid/second')
  await task.call('browser_snapshot', {})
  assert.equal(approvals, 2)
  assert(task.control({ id, replyId, scope, action: 'pause' }))
  assert(task.control({ id, replyId, scope, action: 'resume' }))
  await task.call('browser_snapshot', {})
  assert.equal(approvals, 3)
})

test('pausing in a tool call revokes its approval and requires fresh observation; closing never owns the tab', async () => {
  const { pages, start } = fixture()
  const { task, control, controller, steps, open } = start()
  const plugin = await open()
  try {
    await task.plugin.beforeRequest()
    const snapshot = plugin.tools.find(tool => tool.name === 'browser_snapshot')!
    const pending = snapshot.execute('test', {}, controller.signal)
    await new Promise(resolve => setImmediate(resolve))
    const approval = steps.at(-1)!
    assert.equal(approval.phase, 'approval')
    assert.equal(control('pause'), true)
    assert.equal(steps.at(-1)?.phase, 'paused')
    assert.equal(control('approve', approval.requestId), false)
    assert.equal(control('resume'), true)
    await assert.rejects(pending, /expired/)
    assert.equal(await task.plugin.beforeTool('browser_snapshot'), false)
    await task.plugin.beforeRequest()
    assert.equal(await task.plugin.beforeTool('browser_navigate'), false)
    assert.equal(await task.plugin.beforeTool('browser_snapshot'), true)
    await assert.rejects(task.plugin.verifyFinal(), /最新页面快照/)
  } finally {
    await task.close()
  }
  assert.equal(pages[0]!.isClosed(), false)
  assert.equal(pages[0]!.listenerCount('close'), 0)
})

test('Pi cannot report success from an unobserved or pre-handoff model answer', { timeout: 5000 }, async () => {
  const { start } = fixture()
  const { task, control, controller } = start()
  let requests = 0
  const input = runPi({
    plugins: [task.plugin], signal: controller.signal, protocol: 'openai-chat', systemPrompt: '', modelId: 'local',
    baseURL: 'https://example.invalid/v1', messages: [{ role: 'user', text: 'Read the page' }],
    request: async () => {
      const first = ++requests === 1
      assert.equal(control('pause'), !first)
      const choice = first ? {
        delta: { tool_calls: [{ index: 0, id: 'read', type: 'function', function: { name: 'browser_snapshot', arguments: '{}' } }] },
        finish_reason: 'tool_calls',
      } : { delta: { content: 'Unverified result' }, finish_reason: 'stop' }
      const chunk = JSON.stringify({ choices: [{ index: 0, ...choice }] })
      return new Response('data: ' + chunk + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
    },
    containsSecret: () => false, invalidReply: () => new Error('Invalid reply'), noProgress: () => new Error('Stalled'), limitReached: () => new Error('Limit'),
  })
  let resumed = 0
  await assert.rejects(async () => {
    for await (const event of input) {
      assert.notEqual(typeof event, 'string')
      if (typeof event !== 'string' && event.progress.phase === 'approval') assert(control('pause'))
      if (typeof event !== 'string' && event.progress.phase === 'paused') {
        assert.equal(control('resume'), true)
        resumed++
      }
    }
  }, /最新页面快照/)
  assert.equal(requests, 2)
  assert.equal(resumed, 2)
})
