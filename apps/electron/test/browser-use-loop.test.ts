// The Pi loop, protocol translation and browser tools are real. Only model output is scripted.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import type { BrowserProgress } from '@solipaw/api/desktop'
import type { FingerprintBrowsers } from '../src/core/browsers/fingerprint-browsers'
import { BrowserMirror } from '../src/core/browsers/mirror'
import { BrowserTasks } from '../src/core/agent/browser-task'
import { runPi, type AgentPlugin } from '@solipaw/agent-core'

type Payload = {
  messages: Array<{ role: string; content: unknown; tool_call_id?: string }>
  tools: Array<{ function: { name: string } }>
}
type Call = { name: string; args?: Record<string, string> }
const snapshot = { name: 'browser_snapshot' }
const order = 'Check the requested fixture.'
const system = (body: Payload) => body.messages.filter(row => row.role === 'system').map(row => row.content).join('\n')
const toolNames = (body: Payload) => body.tools.map(tool => tool.function.name)

function loop<Progress>(
  plugin: AgentPlugin<Progress>, answer: (step: number, request: Payload) => string | Call[],
  vision = false, progress?: (event: Progress) => void, signal = new AbortController().signal,
) {
  const bodies: Payload[] = []
  const input = runPi({
    plugins: [plugin], signal, protocol: 'openai-chat', modelId: 'local', baseURL: 'https://fixture.invalid/v1',
    systemPrompt: 'Use the test connection.', messages: [{ role: 'user', text: order }],
    metadata: {
      id: 'local', name: 'local', contextWindow: 8192, maxOutput: 1024,
      order: 0, enabled: true, deprecated: false, recommended: false, capabilities: vision ? ['tools', 'vision'] : ['tools'],
    },
    request: async (_, init) => {
      const payload = JSON.parse(String(init?.body)) as Payload
      const step = bodies.push(payload)
      const reply = answer(step, payload)
      const choice = typeof reply === 'string'
        ? { delta: { content: reply }, finish_reason: 'stop' }
        : { delta: { role: 'assistant', tool_calls: reply.map(({ name, args }, index) => ({
          index, id: 'action-' + step + '-' + index, type: 'function', function: { name, arguments: JSON.stringify(args ?? {}) },
        })) }, finish_reason: 'tool_calls' }
      const chunk = JSON.stringify({ choices: [{ index: 0, ...choice }] })
      return new Response('data: ' + chunk + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
    },
    containsSecret: () => false, invalidReply: () => new Error('Invalid reply'),
    noProgress: () => new Error('Stalled'), limitReached: () => new Error('Limit'),
  })
  return {
    bodies,
    async read() {
      let text = ''
      for await (const event of input) {
        if (typeof event === 'string') text += event
        else progress?.(event)
      }
      return text
    },
  }
}

function scriptedPlugin(options: { fail?: boolean; cancel?: AbortController } = {}) {
  const stats = { calls: 0, closed: 0, verified: 0, vision: undefined as boolean | undefined, remaining: [] as number[] }
  const declaration = {
    name: snapshot.name, label: 'Read', description: 'Read the page',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  }
  const plugin: AgentPlugin<never> = {
    id: 'test.fixture',
    feedback: { blocked: 'One call per response', openingFailed: 'Unavailable', unavailable: 'Inspect again' },
    requiresVerification: false,
    async entryTools() { return [declaration] },
    available(name) { return name === declaration.name },
    async open(_signal, _publish, capabilities) {
      stats.vision = capabilities.vision
      return {
        instructions: 'Activated',
        tools: [{
          ...declaration,
          async execute() {
            stats.calls++
            options.cancel?.abort()
            if (options.fail) throw new Error('Scripted failure')
            return {
              content: [{ type: 'text', text: 'Observed' }, { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' }],
              details: undefined,
            }
          },
        }],
      }
    },
    instructions(remaining) { return 'Budget ' + remaining },
    async beforeRequest(remaining) { stats.remaining.push(remaining) },
    async beforeTool() { return true },
    async verifyFinal() { stats.verified++ },
    async close() { stats.closed++ },
  }
  return { plugin, stats }
}

for (const vision of [true, false]) {
  test('OpenAI chat forwards tool images only to a declared vision model, vision=' + vision, async () => {
    const { plugin, stats } = scriptedPlugin()
    const run = loop(plugin, step => step === 1 ? [snapshot, snapshot] : 'Done', vision)
    assert.equal(await run.read(), 'Done')
    assert.equal(stats.vision, vision)
    assert.equal(stats.calls, 1)
    assert.equal(stats.closed, 1)
    assert.equal(stats.verified, 1)
    assert.equal(run.bodies.length, 2)
    assert.match(JSON.stringify(run.bodies[1]), /One call per response/)
    assert.equal(JSON.stringify(run.bodies[1]).includes('data:image/png;base64,aGVsbG8='), vision)
  })
}

test('Pi reserves the last request for delivery, passes a falling budget and stops at its hard cap', async () => {
  const { plugin, stats } = scriptedPlugin()
  const run = loop(plugin, () => [snapshot])
  await assert.rejects(run.read(), /Limit/)
  assert.equal(run.bodies.length, 16)
  assert.equal(stats.calls, 15)
  assert.equal(stats.verified, 0)
  assert.equal(stats.closed, 1)
  const budgets = run.bodies.slice(1).map(body => Number(system(body).match(/Budget (\d+)/)?.[1]))
  assert(budgets.every(Number.isFinite))
  assert(budgets.every((value, index) => !index || value < budgets[index - 1]))
  assert(budgets.at(-1)! <= 1)
  assert.deepEqual(stats.remaining, Array.from({ length: 16 }, (_, i) => 15 - i))
})

test('Pi grants at most eight more requests and still reserves the final one for delivery', async () => {
  const { plugin, stats } = scriptedPlugin()
  const run = loop({ ...plugin, get extendedBudget() { return stats.calls >= 12 } }, () => [snapshot])
  await assert.rejects(run.read(), /Limit/)
  assert.equal(run.bodies.length, 24)
  assert.equal(stats.calls, 23)
  assert.deepEqual(stats.remaining.slice(11, 14), [4, 11, 10])
  assert.equal(stats.remaining.at(-1), 0)
  assert.equal(stats.closed, 1)
})

test('three consecutive failures end the run and cancellation never resends an action', async () => {
  const stalled = scriptedPlugin({ fail: true })
  const failed = loop(stalled.plugin, () => [snapshot])
  await assert.rejects(failed.read(), /Stalled/)
  assert.equal(stalled.stats.calls, 3)
  assert.equal(stalled.stats.closed, 1)
  const controller = new AbortController()
  const cancelled = scriptedPlugin({ cancel: controller })
  const stopped = loop(cancelled.plugin, () => [snapshot], false, undefined, controller.signal)
  await assert.rejects(stopped.read(), { name: 'AbortError' })
  assert.equal(cancelled.stats.calls, 1)
  assert.equal(stopped.bodies.length, 1)
  assert.equal(cancelled.stats.closed, 1)
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
test('approved observations update the active skills, compact previous evidence and gate a real image crop', {
  skip: !executablePath && process.env.SOLIPAW_TEST_BUNDLED !== '1', timeout: 30_000,
}, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
    '<main><label>Marker<input value="never-send"></label><button onclick="document.querySelector(\'main\').innerHTML=document.querySelector(\'template\').innerHTML">Continue</button>' +
    '<p>Private-Past</p>' + Array.from({ length: 500 }, (_, i) => '<p>old-content ' + i + '</p>').join('') +
    '</main><template><h1>Current result</h1><canvas width="100" height="60"></canvas></template>',
  }))
  await page.goto('https://fixture.invalid/step')
  const context = page.context()
  const browsers = { agentContext: async () => context, mirrorContext: () => context } as unknown as FingerprintBrowsers
  const tasks = new BrowserTasks(() => browsers, new BrowserMirror({ context: () => undefined }), {
    allowed: (_scope, tool) => tool !== 'browser_ocr', record() {},
  })
  const ctrl = new AbortController()
  const scope = 'test'
  const id = randomUUID()
  const task = tasks.create(scope, id, randomUUID(), () => ctrl.abort(), { startChat() {}, record: true })
  const approvals: BrowserProgress[] = []
  let visualRef = ''
  const run = loop(task.plugin, (step, payload) => {
    const last = String(payload.messages.at(-1)?.content)
    if (step === 1) return [snapshot]
    if (step === 2) return [{ name: 'browser_click', args: { target: last.match(/button "Continue" \[ref=(e\d+)\]/)?.[1] ?? 'missing' } }]
    if (step === 3) visualRef = last.match(/(v\d+) · canvas/)?.[1] ?? 'missing'
    if (step === 3 || step === 4) return [{ name: 'browser_screenshot', args: { target: visualRef } }]
    return 'Checked'
  }, true, ({ progress: event }) => {
    if (event.phase !== 'approval') return
    approvals.push(event)
    const approval = { action: 'approve' as const, scope, id, replyId: randomUUID(), requestId: event.requestId }
    if (event.visual) assert.equal(task.control({ ...approval, trustReads: true }), false)
    assert(task.control({ ...approval, ...(event.canTrustReads && { trustReads: true as const }) }))
  }, ctrl.signal)
  assert.equal(await run.read(), 'Checked')
  assert.equal(run.bodies.length, 5)
  const [entry, form, result, firstCrop, final] = run.bodies
  assert.deepEqual(toolNames(entry).sort(), ['browser_navigate', 'browser_snapshot'])
  assert.doesNotMatch(system(entry), /The host owns the browser|Match each field/)
  assert.match(system(entry), /Answer directly/)
  assert.match(system(form), /Use the test connection/)
  assert.doesNotMatch(system(form), /Answer directly/)
  assert.match(system(form), /Match each field/)
  assert.match(JSON.stringify(form), /Private-Past/)
  assert(!toolNames(form).includes('browser_screenshot'))
  assert(toolNames(result).includes('browser_screenshot'))
  assert.doesNotMatch(system(result), /Match each field|Private-Past|Current result/)
  assert.match(system(result), /Each dispatched action/, 'automatic verification must retain the action skill')
  assert.match(JSON.stringify(result), /Older browser output omitted/)
  assert.doesNotMatch(JSON.stringify(result), /Private-Past/)
  assert.match(JSON.stringify(result), /Current result/)
  assert.equal(result.messages.filter(row => row.role === 'tool').length, 2)
  assert.equal(result.messages[1].content, order)
  assert.doesNotMatch(JSON.stringify([entry, form, result]), /data:image/)
  assert.match(JSON.stringify(firstCrop), /data:image\/png;base64,iVBOR/)
  assert.equal(JSON.stringify(final).match(/data:image\/png;base64,iVBOR/g)?.length, 1)
  const priorCrop = final.messages.find(row => row.tool_call_id === 'action-3-0')
  assert.match(String(priorCrop?.content), /browser (?:image|output) omitted/)
  assert.doesNotMatch(JSON.stringify(run.bodies), /never-send/)
  assert.equal(approvals.length, 4)
  assert(approvals[0].canTrustReads)
  assert.deepEqual(approvals.slice(2).map(event => event.visual), ['screenshot', 'screenshot'])
  assert.notEqual(approvals[2].requestId, approvals[3].requestId)
  assert.equal(page.isClosed(), false)
})

test('Pi advertises region reads only after activation and uses the same approval boundary for scoped verification', {
  skip: !executablePath && process.env.SOLIPAW_TEST_BUNDLED !== '1', timeout: 30_000,
}, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
    '<section aria-label="Pond"><button onclick="this.textContent=\'Selected\'">Choose</button></section>' +
    '<article>Outside the pond<button>Choose</button></article>',
  }))
  await page.goto('https://fixture.invalid/panel')
  const context = page.context()
  const browsers = { agentContext: async () => context, mirrorContext: () => context } as unknown as FingerprintBrowsers
  const tasks = new BrowserTasks(() => browsers, new BrowserMirror({ context: () => undefined }), {
    allowed: (_scope, tool) => ['browser', 'browser_snapshot', 'browser_click'].includes(tool), record() {},
  })
  const ctrl = new AbortController()
  const scope = 'test', id = randomUUID()
  const task = tasks.create(scope, id, randomUUID(), () => ctrl.abort(), { startChat() {}, record: true })
  const approvals: string[] = []
  let within = ''
  const run = loop(task.plugin, (step, payload) => {
    const last = String(payload.messages.at(-1)?.content)
    if (step === 1) return [snapshot]
    if (step === 2) {
      within = last.match(/region "Pond" \[ref=(e\d+)\]/)?.[1] ?? ''
      assert(within)
      return [{ name: 'browser_snapshot', args: { within } }]
    }
    assert(last.includes('within=' + within))
    assert.doesNotMatch(last, /Outside the pond/)
    if (step === 3) return [{ name: 'browser_click', args: { target: last.match(/button "Choose" \[ref=(e\d+)\]/)?.[1] ?? '' } }]
    assert.match(last, /Selected/)
    return 'Done'
  }, false, ({ progress: event }) => {
    if (event.phase !== 'approval') return
    approvals.push(event.description ?? '')
    assert(task.control({ action: 'approve', scope, id, replyId: randomUUID(), requestId: event.requestId }))
  }, ctrl.signal)
  assert.equal(await run.read(), 'Done')
  assert.deepEqual(task.completed, { snapshots: 3, actions: 1 })
  assert.equal(approvals.length, 4)
  assert(approvals[1].includes(within))
  assert.equal(approvals[3], approvals[1])
  assert.deepEqual(await page.locator('button').allTextContents(), ['Selected', 'Choose'])
})
