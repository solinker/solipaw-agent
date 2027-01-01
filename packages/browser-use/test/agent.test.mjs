import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { BrowserAgentPlugin, browserManifest, recordedTarget, resolveSnapshotTarget } from '@solipaw/browser-use'
import { renderSnapshot } from '../dist/observation/snapshot.js'

function fixture(overrides = {}) {
  const events = []
  const context = {}
  const page = Object.assign(new EventEmitter(), {
    url: () => 'https://example.invalid/', context: () => context, isClosed: () => false,
  })
  const host = {
    async connect() {
      events.push('connect')
      return { page, context, run: () => assert.fail('Unapproved action') }
    },
    ready: async () => { events.push('ready') },
    current: () => true,
    beforeRequest: remaining => events.push(remaining),
    extendedBudget: () => false,
    unverified: () => new Error('Unverified result'),
    release() {
      assert.equal(page.eventNames().length, 0)
      events.push('released')
    },
    ...overrides,
  }
  const plugin = new BrowserAgentPlugin(host)
  const open = () => plugin.open(globalThis.AbortSignal.timeout(12_000), () => {})
  return { plugin, events, open }
}

test('agent browser declarations are inert and recovery validates even a tool-free answer', async () => {
  const { plugin, events } = fixture({ readOnly: true })
  assert.equal(plugin.id, browserManifest.id)
  assert.deepEqual((await plugin.entryTools()).map(tool => tool.name), ['browser_snapshot'])
  assert.equal(plugin.requiresVerification, true)
  await assert.rejects(plugin.verifyFinal(), /Unverified/)
  await plugin.close()
  assert.deepEqual(events, [])
})

test('the plugin obeys host handoff and closes once after draining page listeners', async () => {
  let current = true
  const { plugin, open, events } = fixture({ current: () => current })
  await open()
  assert(plugin.opened)
  await assert.rejects(open(), /已绑定/)
  await plugin.beforeRequest(12)
  assert(await plugin.beforeTool('browser_snapshot'))
  current = false
  plugin.invalidate()
  assert.equal(await plugin.beforeTool('browser_snapshot'), false)
  await assert.rejects(plugin.verifyFinal(), /Unverified/)
  assert.equal(plugin.checkpoint.outcome, 'interrupted')
  assert(!('summary' in plugin.checkpoint))
  await Promise.all([plugin.close(), plugin.close()])
  assert.equal(plugin.opened, false)
  assert.deepEqual(events, ['connect', 'ready', 12, 'ready', 'ready', 'ready', 'released'])
})

test('partial activation and cancellation during selection both drain ownership exactly once', async () => {
  const stopped = fixture()
  await Promise.all([assert.rejects(stopped.open(), { name: 'AbortError' }), stopped.plugin.close()])
  assert(!stopped.events.includes('connect'))

  const failed = fixture({ connect: async () => { throw new Error('Locked') } })
  await assert.rejects(failed.open(), /Locked/)
  await Promise.all([failed.plugin.close(), failed.plugin.close()])
  assert.deepEqual(failed.events, ['released'])

  const connecting = Promise.withResolvers()
  const pending = fixture({
    async connect(signal) {
      connecting.resolve()
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      pending.events.push('selection stopped')
      signal.throwIfAborted()
    },
  })
  const opening = pending.open()
  await connecting.promise
  await Promise.all([assert.rejects(opening, { name: 'AbortError' }), pending.plugin.close()])
  assert.deepEqual(pending.events, ['selection stopped', 'released'])
})

test('recorded targets use the serializer and reject duplicates, embedded rows and partial evidence', () => {
  const label = 'Save "local"'
  const { text } = renderSnapshot([{ role: 'button', name: label, ref: 'f1e13' }])
  assert.deepEqual(recordedTarget('button “' + label + '”'), { role: 'button', label })
  assert.equal(recordedTarget('button “' + 'x'.repeat(36) + '”').label, '')
  assert.equal(recordedTarget('button “a@example.invalid”').label, '')
  const match = snapshot => resolveSnapshotTarget(snapshot, 'button', label)
  assert.deepEqual(match(text), { ref: 'f1e13' })
  assert.deepEqual(match(text + '\n' + text), { reason: 'ambiguous' })
  assert.deepEqual(match(text + '\n[Snapshot truncated]'), { reason: 'ambiguous' })
  assert.deepEqual(match('[Partial snapshot within=e2 offset=0]\n' + text), { reason: 'ambiguous' })
  assert.deepEqual(match('- paragraph ' + JSON.stringify(text)), { reason: 'missing' })
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
test('a durable pending checkpoint precedes the page effect, and a failed commit prevents it', {
  skip: !executablePath, timeout: 30_000,
}, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html', body: '<button onclick="window.effect(); this.textContent=\'Saved\'">Save</button>',
  }))
  await page.goto('https://example.invalid/')
  const sequence = []
  await page.exposeFunction('effect', () => sequence.push('click'))
  let deny = true
  const { plugin, open } = fixture({
    async connect() {
      return {
        page, context: page.context(),
        run: (_action, perform) => perform(),
        beforeDispatch() {
          sequence.push([plugin.checkpoint.outcome, plugin.checkpoint.actions])
          if (deny) throw new Error('private database path')
        },
      }
    },
  })
  t.after(() => plugin.close())
  const extension = await open()
  const call = (name, args) => extension.tools.find(tool => tool.name === name).execute(name, args)
  const click = async () => {
    const { content } = await call('browser_snapshot', {})
    const { ref: target } = resolveSnapshotTarget(content[0].text, 'button', 'Save')
    assert(target)
    return call('browser_click', { target })
  }
  await assert.rejects(click(), { message: '无法保存操作状态，已阻止此次操作。' })
  assert.equal(await page.locator('button').textContent(), 'Save')
  assert.deepEqual(sequence, [['pending', 1]])
  assert.equal(plugin.checkpoint.actions, 0)
  assert.equal(plugin.checkpoint.uncertain, 0)
  deny = false
  await click()
  await plugin.verifyFinal()
  assert.equal(plugin.checkpoint.outcome, 'changed')
  assert.deepEqual(sequence, [['pending', 1], ['pending', 1], 'click'])
})
