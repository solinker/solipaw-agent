import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { BrowserUseSession } from '@solipaw/browser-use'

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
const options = { skip: !executablePath, timeout: 35_000 }
const sample = '<main><canvas width=160 height=80></canvas></main>'
const style = '<style>body{margin:0;height:2200px}main{position:absolute;left:60px;top:150px}</style>'

async function fixture(t, body = sample, vision = true) {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  const grants = { screenshot: true }
  const session = new BrowserUseSession({ extended: true, allowed: name => name !== 'browser_screenshot' || grants.screenshot })
  t.after(async () => { await session.close(); await browser.close() })
  const page = await browser.newPage({ viewport: { width: 720, height: 520 }, deviceScaleFactor: 2 })
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: style + body }))
  await page.goto('https://fixture.invalid/start')
  const shots = t.mock.method(page, 'screenshot')
  const requests = []
  const approval = { before: undefined, deny: false }
  const plugin = await session.activate({
    page, context: page.context(),
    async run(action, perform) {
      requests.push(action)
      if (action.name === 'browser_screenshot') {
        assert.equal(action.requiresApproval, true)
        if (approval.deny) throw new Error('Declined')
        await approval.before?.()
      }
      return perform()
    },
  }, { vision })
  const tools = new Map(plugin.tools.map(item => [item.name, item]))
  const snapshot = async () => {
    const result = await tools.get('browser_snapshot').execute('observe', {})
    assert.deepEqual(result.content.map(part => part.type), ['text'])
    return result.content[0].text
  }
  const ref = async () => {
    const match = (await snapshot()).match(/\b(v[1-9]\d*) · canvas\b/)
    assert.ok(match, 'expected a real, visible canvas reference')
    return match[1]
  }
  const capture = target => tools.get('browser_screenshot').execute('capture', { target })
  return { session, page, grants, shots, requests, approval, tools, snapshot, ref, capture }
}

test('visual reads require a current visual target, a vision model and an explicit approval', options, async t => {
  const f = await fixture(t)
  assert.equal(f.session.available('browser_screenshot'), false)
  await assert.rejects(f.capture('v1'))
  assert.equal(f.requests.length, 0)
  const target = await f.ref()
  assert.equal(f.shots.mock.callCount(), 0)
  for (const forged of ['e1', 'v0', 'v999999', 'canvas', '../../secret']) await assert.rejects(f.capture(forged))
  assert.equal(f.requests.length, 1)
  f.approval.deny = true
  await assert.rejects(f.capture(target), /Declined/)
  assert.equal(f.shots.mock.callCount(), 0)
  f.approval.deny = false
  f.approval.before = () => { f.grants.screenshot = false }
  await assert.rejects(f.capture(target))
  assert.equal(f.shots.mock.callCount(), 0)
  f.grants.screenshot = true
  f.approval.before = undefined
  const result = await f.capture(target)
  const image = result.content.find(part => part.type === 'image')
  assert.equal(image?.mimeType, 'image/png')
  const png = Buffer.from(image.data, 'base64')
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [160, 80])
  assert.equal(f.shots.mock.callCount(), 1)
  assert.equal(f.requests.at(-1).name, 'browser_screenshot')
  assert.doesNotMatch(JSON.stringify(f.requests), /base64|iVBORw0KGgo/)
  const nonvisual = new BrowserUseSession({ extended: true, allowed: () => true })
  t.after(() => nonvisual.close())
  const plain = await nonvisual.activate({
    page: f.page, context: f.page.context(), run: (_action, perform) => perform(),
  }, { vision: false })
  assert(!plain.tools.some(tool => tool.name === 'browser_screenshot'))
  await plain.tools.find(tool => tool.name === 'browser_snapshot').execute('read', {})
  assert.equal(nonvisual.available('browser_screenshot'), false)
  assert.equal(f.shots.mock.callCount(), 1)
})

test('credentials, iframe overlaps and excluded ancestors never become visual targets', options, async t => {
  const body = '<main><form><canvas width=80 height=60></canvas></form>' +
    '<canvas width=160 height=80></canvas><br><canvas width=160 height=80></canvas>' +
    '<input type=password value="secret-key-123" style="position:absolute;top:70px;left:14px;width:30px;pointer-events:none">' +
    '<iframe srcdoc="<b>secret-frame-123</b>" style="position:absolute;top:155px;left:14px;width:25px;height:10px;pointer-events:none"></iframe></main>'
  const f = await fixture(t, body)
  const text = await f.snapshot()
  assert.doesNotMatch(text, /Visual regions|secret-/)
  assert.equal(f.session.available('browser_screenshot'), false)
  await assert.rejects(f.capture('v1'))
  assert.equal(f.requests.length, 1)
  assert.equal(f.shots.mock.callCount(), 0)
})

test('layout, scroll, sensitive overlays, navigation and handoff invalidate pending visual approvals', options, async t => {
  const f = await fixture(t)
  const changes = [
    () => f.page.locator('main').evaluate(node => { node.style.left = '84px' }),
    () => f.page.evaluate(() => window.scrollTo(0, 30)),
    () => f.page.locator('main').evaluate(node => {
      node.insertAdjacentHTML('beforeend', '<input type=password style="position:absolute;top:4px;left:2px;width:20px;pointer-events:none">')
    }),
    () => f.page.locator('canvas').evaluate(node => node.replaceWith(node.cloneNode())),
    () => f.session.invalidate(),
    () => f.page.goto('https://fixture.invalid/other'),
  ]
  for (const change of changes) {
    await f.page.goto('https://fixture.invalid/start')
    const target = await f.ref()
    f.approval.before = change
    await assert.rejects(f.capture(target))
    assert.equal(f.shots.mock.callCount(), 0)
    f.approval.before = undefined
    await f.page.goto('https://fixture.invalid/new')
    const current = await f.ref()
    assert.notEqual(current, target)
    const count = f.requests.length
    await assert.rejects(f.capture(target))
    assert.equal(f.requests.length, count)
    assert.equal(f.shots.mock.callCount(), 0)
  }
})

test('a page that moves during an approved capture never returns the stale image', options, async t => {
  const f = await fixture(t)
  const target = await f.ref()
  f.shots.mock.restore()
  const screenshot = f.page.screenshot.bind(f.page)
  const changed = t.mock.method(f.page, 'screenshot', async settings => {
    const data = await screenshot(settings)
    await f.page.locator('main').evaluate(node => { node.style.top = '200px' })
    return data
  })
  await assert.rejects(f.capture(target))
  assert.equal(changed.mock.callCount(), 1)
})

test('revoking the visual grant while Chrome is capturing discards the result before delivery', options, async t => {
  const f = await fixture(t)
  const target = await f.ref()
  f.shots.mock.restore()
  const screenshot = f.page.screenshot.bind(f.page)
  const changed = t.mock.method(f.page, 'screenshot', async settings => {
    const data = await screenshot(settings)
    f.grants.screenshot = false
    return data
  })
  await assert.rejects(f.capture(target))
  assert.equal(changed.mock.callCount(), 1)
})

test('replacing an image source in-place invalidates approval without revealing the URL', options, async t => {
  const data = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
  const body = '<main><img width=160 height=80 src="' + data + '#private" alt="Layout"></main>'
  const f = await fixture(t, body)
  const initial = await f.snapshot()
  const target = initial.match(/\b(v[1-9]\d*) · img\b/)?.[1]
  assert(target)
  assert.doesNotMatch(initial, /base64|private/)
  f.approval.before = () => f.page.locator('img').evaluate(async node => {
    node.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"></svg>'
    await node.decode()
  })
  await assert.rejects(f.capture(target), /区域已变化/)
  assert.doesNotMatch(JSON.stringify(f.requests), /base64|private/)
  assert.equal(f.shots.mock.callCount(), 0)
})

test('a visual region links to the same observed image by DOM identity, never an adjacent button', options, async t => {
  const f = await fixture(t, '<main><button>View</button><canvas role="img" aria-label="Forecast" width="170" height="60"></canvas></main>')
  const text = await f.snapshot()
  const id = text.match(/img "Forecast" \[ref=(e\d+)\]/)?.[1]
  assert(id)
  const linked = text.split('\n').find(line => /^v\d+ · canvas/.test(line))
  assert(linked?.endsWith(' · ' + id + ' · img “Forecast”'))
  assert.equal(f.shots.mock.callCount(), 0)
})
