import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { BrowserUseSession, browserManifest, browserToolPermission, browserTools } from '@solipaw/browser-use'

const names = tools => tools.map(tool => tool.name)
const read = ['browser_snapshot', 'browser_wait_for']
const interact = ['browser_click', 'browser_hover', 'browser_type', 'browser_select_option', 'browser_scroll']

function fixture(run = () => assert.fail('Only a user-approved tool may run')) {
  const context = {}
  let url = 'about:blank'
  const page = Object.assign(new EventEmitter(), {
    url: () => url, context: () => context, isClosed: () => false,
    navigate() { url = 'https://example.invalid/'; page.emit('framenavigated') },
  })
  return { context, page, run }
}

test('package identity and the eight Pi declarations match their permission groups', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(browserManifest.id, 'solipaw.browser')
  assert.equal(browserManifest.version, manifest.version)
  const all = names(await browserTools())
  assert.deepEqual(all.sort(), [...read, ...interact, 'browser_navigate'].sort())
  for (const name of read) assert.equal(browserToolPermission(name), 'read')
  for (const name of interact) assert.equal(browserToolPermission(name), 'interact')
  assert.equal(browserToolPermission('browser_navigate'), 'navigate')
  for (const name of ['browser_press_key', 'browser_eval', 'constructor', '__proto__'])
    assert.equal(browserToolPermission(name), undefined)
})

test('a host cannot mutate another session’s tool declarations or cached validators', async t => {
  const first = new BrowserUseSession()
  const second = new BrowserUseSession()
  t.after(() => Promise.all([first.close(), second.close()]))
  const entry = (await first.entryTools()).find(item => item.name === 'browser_navigate')
  entry.name = 'other'
  entry.parameters.properties.url.maxLength = 1
  const a = await first.activate(fixture())
  const b = await second.activate(fixture())
  const navigate = tools => tools.find(item => item.name === 'browser_navigate')
  navigate(a.tools).parameters.properties.url.maxLength = 2
  assert.equal(navigate(b.tools).parameters.properties.url.maxLength, 4096)
  assert.equal(navigate(await second.entryTools()).parameters.properties.url.maxLength, 4096)
  await assert.rejects(navigate(b.tools).execute('test', { url: 'x'.repeat(4097) }), /参数无效/)
})

test('describing entry tools needs no page; activation is single-use and closing leaves the tab alone', async () => {
  const session = new BrowserUseSession()
  assert.match(session.entryInstructions, /Answer directly/)
  assert.equal(session.requiresVerification, false)
  assert.deepEqual(names(await session.entryTools()), ['browser_snapshot', 'browser_navigate'])
  assert.equal(session.available('browser_click'), false)
  const host = fixture()
  const plugin = await session.activate(host)
  assert.match(plugin.instructions, /The host owns the browser/)
  assert.doesNotMatch(plugin.instructions, /^---/)
  const registered = []
  plugin.register({ registerTool: tool => registered.push(tool) })
  assert.deepEqual(names(registered), names(await browserTools()))
  assert(registered.every(tool => tool.replay === 'never' && tool.executionMode === 'sequential'))
  assert.equal(session.available('browser_snapshot'), false)
  assert.equal(session.available('browser_navigate'), true)
  await assert.rejects(session.activate(fixture()), /已绑定/)
  host.page.navigate()
  assert.equal(session.available('browser_snapshot'), true)
  assert.equal(session.available('browser_wait_for'), false)
  session.invalidate()
  assert.equal(session.available('browser_navigate'), false)
  await session.close()
  assert.equal(session.observed, false)
  assert.deepEqual(await session.entryTools(), [])
  assert.equal(host.page.eventNames().length, 0)
  await assert.rejects(session.activate(host), /已关闭/)
})

test('recovery hides navigation and interaction even from direct Pi registration', async t => {
  const session = new BrowserUseSession({ readOnly: true })
  t.after(() => session.close())
  assert.equal(session.requiresVerification, true)
  assert.match(session.entryInstructions, /read-only/)
  assert.deepEqual(names(await session.entryTools()), ['browser_snapshot'])
  const host = fixture()
  host.page.navigate()
  const plugin = await session.activate(host)
  assert.deepEqual(names(plugin.tools), read)
  const wait = plugin.tools.find(tool => tool.name === 'browser_wait_for')
  await assert.rejects(wait.execute('test', { text: 'Ready' }), /不可用/)
  assert.equal(session.available('browser_navigate'), false)
})

test('a grant revoked during approval cannot dispatch the operation or an automatic follow-up read', async t => {
  let permitted = true
  const session = new BrowserUseSession({ allowed: () => permitted })
  t.after(() => session.close())
  let requests = 0
  const host = fixture((_action, perform) => {
    requests++
    permitted = false
    return perform()
  })
  const plugin = await session.activate(host)
  const navigate = plugin.tools.find(tool => tool.name === 'browser_navigate')
  await assert.rejects(navigate.execute('test', { url: 'https://example.invalid' }), /不可用/)
  assert.equal(requests, 1)
  assert.equal(session.observed, false)
  assert.deepEqual(await session.entryTools(), [])
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
test('verified actions use a separate host approval and never replay a write after a denied read', {
  skip: !executablePath, timeout: 30_000,
}, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  const session = new BrowserUseSession()
  t.after(async () => { await session.close(); await browser.close() })
  const page = await browser.newPage()
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html', body: '<button onclick="this.textContent=String(+this.textContent+1)">0</button>',
  }))
  const approvals = []
  let rejectRead = false
  const plugin = await session.activate({
    page, context: page.context(),
    run(action, perform) {
      approvals.push(action.name)
      if (rejectRead && action.name === 'browser_snapshot') throw new Error('Declined')
      return perform()
    },
  })
  const call = (name, args) => plugin.tools.find(tool => tool.name === name).execute('test', args)
  const first = await call('browser_navigate', { url: 'https://example.invalid/' })
  assert.deepEqual(approvals, ['browser_navigate', 'browser_snapshot'])
  assert.equal(session.observed, true)
  assert.equal(session.available('browser_click'), true)
  const target = first.content[1].text.match(/button "0" \[ref=(e\d+)\]/)?.[1]
  assert(target)
  rejectRead = true
  await assert.rejects(call('browser_click', { target }), /Do not repeat/)
  assert.deepEqual(approvals.slice(2), ['browser_click', 'browser_snapshot'])
  assert.equal(session.observed, false)
  assert.equal(session.available('browser_click'), false)
  await assert.rejects(call('browser_click', { target }), /快照/)
  assert.equal(await page.locator('button').textContent(), '1')
  rejectRead = false
  await call('browser_snapshot', {})
  assert.equal(session.observed, true)
  await page.reload()
  assert.equal(session.observed, false)
  assert.equal(session.available('browser_click'), false)
  assert.equal(session.available('browser_navigate'), false)
  assert.equal(session.available('browser_snapshot'), true)
  await call('browser_snapshot', {})
  session.invalidate()
  assert.equal(session.observed, false)
  await session.close()
  assert.equal(page.isClosed(), false)
})
