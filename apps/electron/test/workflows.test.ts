import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { call } from '@orpc/server'
import { workflowDefinitionSchema, type Workflow, type WorkflowDefinition, type WorkflowRun } from '@solipaw/api/desktop'
import type { CoreServices } from '../src/core/router/base'
import { workflowsRouter } from '../src/core/router/workflows'
import { BrowserTasks } from '../src/core/agent/browser-task'
import { Workflows } from '../src/core/agent/workflows'
import { capture, uniqueTarget } from '../src/core/agent/workflows-steps'
import { BrowserMirror } from '../src/core/browsers/mirror'
import type { FingerprintBrowsers } from '../src/core/browsers/fingerprint-browsers'
import { openLocalDatabase } from '../src/core/storage/db/database'
import { KeyValueRepository } from '../src/core/storage/repositories'
import { modelScope } from '../src/core/ai/scope'

const source = 'https://example.invalid'
const profileId = randomUUID()
const basic: WorkflowDefinition = { name: 'Example', profileId, schedule: null, steps: [{ kind: 'observe', source }] }
const identity = ({ id, revision }: Pick<Workflow, 'id' | 'revision'>) => ({ id, revision })
const defaultTasks = {} as BrowserTasks

async function fixture(t: TestContext, tasks = defaultTasks) {
  const dir = mkdtempSync(path.join(tmpdir(), 'solipaw-workflows-'))
  const { db } = openLocalDatabase(dir)
  const store = new KeyValueRepository(db)
  const clock = { now: Date.now(), owner: 'local', notices: [] as string[] }
  const context = { workspace: { owner: async () => clock.owner } } as unknown as CoreServices
  const scope = await modelScope(context)
  const create = () => new Workflows(store, tasks, () => modelScope(context), (_, body) => clock.notices.push(body), () => clock.now)
  const workflows = context.workflows = create()
  t.after(() => { workflows.close(); db.$client.close(); rmSync(dir, { recursive: true, force: true }) })
  const save = (definition: WorkflowDefinition = basic) => workflows.change(scope, { action: 'save', definition }).items[0]
  const run = (item: Workflow, fields: Partial<WorkflowRun> = {}) =>
    workflows.run({ scope, ...identity(item), from: 0, values: [], occurrence: null, ...fields }, new AbortController().signal)
  return { workflows, scope, clock, context, store, create, save, run }
}

test('only reviewed recordings are written to SQLite and stale edits cannot consume a newer recording', async t => {
  const { workflows: w, scope, store, clock, create } = await fixture(t)
  const thread = randomUUID()
  w.record(scope, thread, profileId, {
    name: 'browser_navigate', args: { url: source + '/private/secret?q=secret' },
  })
  const older = w.list(scope).recordings[0]!
  w.record(scope, thread, profileId, {
    name: 'browser_type', args: { text: 'secret', target: 'e902' }, targetLabel: 'textbox “Order”', origin: source,
  })
  const fresh = w.list(scope).recordings[0]!
  assert.deepEqual(fresh.steps, [{ kind: 'open', url: '' }, { kind: 'type', source, role: 'textbox', label: 'Order' }])
  assert.deepEqual(store.entries('workflow:'), [])
  assert.throws(() => w.change(scope, { action: 'discard', ...identity(older) }), /变化/)
  assert.equal(workflowDefinitionSchema.safeParse({ ...basic, steps: fresh.steps }).success, false)
  const steps = [{ kind: 'open' as const, url: source + '/orders' }, fresh.steps[1]]
  const catalog = w.change(scope, { action: 'save', recording: identity(fresh), definition: { ...basic, steps } })
  assert.equal(catalog.recordings.length, 0)
  const restarted = create()
  try { assert.deepEqual(restarted.list(scope), catalog) } finally { restarted.close() }
  assert(!JSON.stringify(store.entries('workflow:')).includes('secret'))
  assert.equal(w.list('someone-else').items.length, 0)
  w.record(scope, thread, profileId, { name: 'browser_click', args: {}, targetLabel: 'button “Next”' })
  clock.now += 30 * 60_000
  assert.deepEqual(w.list(scope).recordings, [])
})

test('different workspace, unexpected JS, unsafe URLs, implicit inputs and stale versions fail closed', async t => {
  const { scope, context, clock, save } = await fixture(t)
  const item = save()
  const change = () => call(workflowsRouter.change, { scope, command: { action: 'delete', ...identity(item) } }, { context })
  clock.owner = 'another-person'
  await assert.rejects(change, /已切换工作空间/)
  clock.owner = 'local'
  for (const step of [
    { kind: 'js', code: 'alert(1)' }, { kind: 'type', source, role: 'textbox', label: 'Text', text: 'secret' },
    ...['file:///tmp/file', source + '/?example', 'https://a@host.test', source + '/#secret', 'javascript:void(0)']
      .map(url => ({ kind: 'open', url })),
  ]) assert(!workflowDefinitionSchema.safeParse({ ...basic, steps: [step] }).success)
  await change()
  await assert.rejects(change, /变化/)
})

test('scheduled occurrences notify once, require confirmation, coalesce missed runs and survive restarts', async t => {
  const { workflows: w, scope, clock, create, save } = await fixture(t)
  const time = clock.now + 1
  const item = save({ ...basic, schedule: { nextAt: time, repeat: 'hourly' } })
  await w.tick()
  assert.equal(clock.notices.length, 0)
  clock.now += 5 * 3_600_000 + 100
  await w.tick()
  await w.tick()
  const restarted = create()
  try { await restarted.tick() } finally { restarted.close() }
  assert.equal(clock.notices.length, 1)
  assert.equal(w.list(scope).items[0].last, null)
  const skip = { action: 'skip' as const, ...identity(item), occurrence: time }
  const next = w.change(scope, skip).items[0]
  assert.equal(next.schedule!.nextAt, time + 6 * 3_600_000)
  assert.throws(() => w.change(scope, skip), /变化/)
  clock.now = next.schedule!.nextAt
  await w.tick()
  assert.equal(clock.notices.length, 2)
})

test('semantic targets use an exact current row, reject truncation, forged refs and duplicates', () => {
  const row = '- button "Save" [ref=e11]'
  assert.equal(uniqueTarget('  ' + row + ' [checked=true]', 'button', 'Save'), 'e11')
  assert.throws(() => uniqueTarget(row + '\n' + row, 'button', 'Save'))
  assert.throws(() => uniqueTarget(row + '\n[Snapshot truncated]', 'button', 'Save'))
  assert.throws(() => uniqueTarget('- paragraph ' + JSON.stringify(row), 'button', 'Save'))
  assert.throws(() => uniqueTarget(row, 'button', 'Sav'))
  assert.deepEqual(capture({ name: 'browser_wait_for', args: { text: 'private' } }), { kind: 'wait', text: '', source: '' })
})

test('a failed observation after dispatch consumes the schedule and never repeats the write', async t => {
  const calls: string[] = []
  const tasks = {
    create: () => ({
      open: async () => {}, close: async () => {}, origin: () => source,
      call: async (name: string, args: Record<string, unknown>) => {
        calls.push(name)
        if (name === 'browser_snapshot') return '- textbox "Note" [ref=e44]'
        assert.deepEqual(args, { target: 'e44', text: 'private' })
        throw new Error('private')
      },
    }),
    forget: () => {},
  } as unknown as BrowserTasks
  const { scope, workflows: w, run, save, clock, store } = await fixture(t, tasks)
  const occurrence = clock.now + 10
  const item = save({
    ...basic, schedule: { nextAt: occurrence, repeat: 'once' },
    steps: [{ kind: 'type', role: 'textbox', label: 'Note', source }],
  })
  clock.now = occurrence
  const start = () => run(item, { occurrence, values: [{ step: 0, text: 'private' }] })
  const events = []
  for await (const event of start()) events.push(event)
  assert.deepEqual(calls, ['browser_snapshot', 'browser_type'])
  assert.equal(w.list(scope).items[0].schedule, null)
  assert.equal(w.list(scope).items[0].last?.reason, 'uncertain')
  assert(!JSON.stringify([events, store.entries('workflow:')]).includes('private'))
  await assert.rejects(start().next(), /变化/)
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
test('isolated Chrome replays only approved steps, verifies fresh targets and stops without closing the tab', {
  skip: !executablePath, timeout: 40_000,
}, async t => {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.route(source + '/**', route => route.fulfill({ contentType: 'text/html', body:
    '<button onclick="this.textContent=\'Done\'">Save</button><button onclick="this.textContent=\'Hidden\'">Later</button>',
  }))
  const browsers = { agentContext: async () => context, mirrorContext: () => context } as unknown as FingerprintBrowsers
  const tasks = new BrowserTasks(() => browsers, new BrowserMirror({ context: () => undefined }))
  const { workflows: w, scope, save, run } = await fixture(t, tasks)
  const item = save({ ...basic, steps: [
    { kind: 'open', url: source + '/orders' },
    { kind: 'click', source, role: 'button', label: 'Save' },
    { kind: 'click', source, role: 'button', label: 'Later' },
  ] })
  let count = 0
  for await (const event of run(item)) {
    if (event.type === 'finish') {
      assert.equal(event.result.status, 'stopped')
      assert.equal(event.result.verified, 2)
    } else if (event.progress.phase === 'approval') {
      const { runId, progress: { requestId } } = event
      const command = { scope, runId, requestId, action: event.step === 2 ? 'reject' as const : 'approve' as const }
      assert(!w.control({ ...command, scope: 'other' }))
      assert(w.control(command))
      assert(!w.control(command))
      count++
    }
  }
  assert.equal(count, 5)
  assert(!page.isClosed())
  assert.equal(await page.locator('button').allTextContents().then(labels => labels.join()), 'Done,Later')
})

test('v1 JSON scripts carry no local identity, run history, schedule or values and preview never persists', async t => {
  const { scope, context, save, clock, workflows } = await fixture(t)
  const item = save({ ...basic, schedule: { repeat: 'weekly', nextAt: clock.now + 100_000 } })
  const script = await call(workflowsRouter.exportScript, { scope, ...identity(item) }, { context })
  assert.deepEqual(script, { format: 'solipaw.workflow', version: 1, name: basic.name, steps: basic.steps })
  const preview = (input: unknown) => call(workflowsRouter.preview, { scope, json: JSON.stringify(input) }, { context })
  assert.deepEqual(await preview(script), script)
  for (const invalid of [
    { ...script, version: 2 }, { ...script, profileId: item.profileId }, { ...script, schedule: item.schedule },
    { ...script, steps: [{ kind: 'open', url: source + '/?a=private' }] },
    { ...script, steps: [{ kind: 'type', role: 'textbox', label: 'Example', source, text: 'private' }] },
    { ...script, steps: [{ kind: 'shell', command: 'whoami' }] },
  ]) await assert.rejects(preview(invalid), /SoliPaw v1/)
  assert.throws(() => workflows.preview('甲'.repeat(200_000)), /512 KB/)
  assert.deepEqual(workflows.list(scope).items, [item])
  clock.owner = 'different-workspace'
  await assert.rejects(preview(script), /切换工作空间/)
})

test('an approved conversation action can be saved and replayed after refs change, without capturing input values', {
  skip: !executablePath, timeout: 40_000,
}, async t => {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.route(source + '/**', route => route.fulfill({ contentType: 'text/html', body:
    '<label>Code<input></label><button onclick="this.textContent=\'Recorded\'">Continue</button>',
  }))
  await page.goto(source)
  const browsers = { agentContext: async () => context, mirrorContext: () => context } as unknown as FingerprintBrowsers
  const tasks: BrowserTasks = new BrowserTasks(() => browsers, new BrowserMirror({ context: () => undefined }), {
    allowed: () => true,
    record: (...args) => workflows.record(...args),
  })
  const { scope, workflows, run, store } = await fixture(t, tasks)
  const thread = randomUUID()
  const ctrl = new AbortController()
  const chat = tasks.create(scope, thread, profileId, () => ctrl.abort(), { record: true })
  let oldRef = ''
  try {
    await chat.open(ctrl.signal, event => {
      if (event.phase === 'approval')
        chat.control({ id: thread, scope, replyId: randomUUID(), action: 'approve', requestId: event.requestId })
    })
    const initial = await chat.call('browser_snapshot', {})
    oldRef = uniqueTarget(initial, 'textbox', 'Code')
    const typed = await chat.call('browser_type', { target: oldRef, text: 'never-record-this' })
    await chat.call('browser_click', { target: uniqueTarget(typed, 'button', 'Continue') })
  } finally { await chat.close() }
  const capture = workflows.list(scope).recordings[0]!
  assert.deepEqual(capture.steps, [
    { kind: 'type', source, role: 'textbox', label: 'Code' },
    { kind: 'click', source, role: 'button', label: 'Continue' },
  ])
  const saved = workflows.change(scope, {
    action: 'save', recording: identity(capture), definition: { ...basic, steps: capture.steps },
  }).items[0]
  await page.locator('body').evaluate(body => {
    body.innerHTML = '<div>Updated</div><button>Decoy</button><label>Code<input></label><button onclick="this.textContent=\'Done\'">Continue</button>'
  })
  let changedRef = false
  for await (const event of run(saved, { values: [{ step: 0, text: 'for-this-run' }] })) {
    if (event.type === 'finish') {
      assert.equal(event.result.status, 'complete')
      assert.equal(event.result.verified, 2)
    } else if (event.progress.phase === 'approval') {
      const { description, requestId } = event.progress
      if (description?.includes('textbox')) changedRef = !description.includes(' ' + oldRef + ' ')
      assert(workflows.control({ scope, action: 'approve', runId: event.runId, requestId }))
    }
  }
  assert(changedRef)
  assert.equal(await page.locator('input').inputValue(), 'for-this-run')
  assert.deepEqual(await page.locator('button').allTextContents(), ['Decoy', 'Done'])
  assert(!JSON.stringify(store.entries('workflow:')).match(/never-record-this|for-this-run/))
  assert.deepEqual(workflows.list(scope).recordings, [])
})
