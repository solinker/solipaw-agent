import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { BrowserUseSession } from '@solipaw/browser-use'
import { renderSnapshot } from '../dist/observation/snapshot.js'
import { querySnapshot } from '../dist/observation/query.js'

const viewport = { width: 800, height: 480 }
const box = (x, y = 20) => ({ x, y, width: 60, height: 24 })
const action = (ref, x, name = 'Open') => ({ role: 'button', name, ref, box: box(x) })
const find = (snapshot, query, within) => JSON.parse(querySnapshot(snapshot, 'browser_find', { query, role: 'button', within })).records

test('nested headings own their action bars and separate records cannot borrow titles from siblings', () => {
  const card = (heading, ref, button) => ({ role: 'article', name: 'Listing', ref, children: [
    { role: 'generic', children: [{ role: 'heading', name: heading }, 'Tuesday'] },
    { role: 'group', children: ['Available', action(button, 40)] },
  ] })
  const nodes = [{ role: 'region', name: 'Workshop', children: [
    card('Aster', 'e1', 'e2'), card('Poppy', 'e3', 'e4'),
    { role: 'generic', ref: 'e5', children: ['Jade', action('e6', 100)] },
    { role: 'generic', ref: 'e7', children: ['Rose', action('e8', 180)] },
  ] }]
  const snapshot = renderSnapshot(nodes)
  assert.deepEqual(find(snapshot, 'Open').map(r => [r.regionRef, r.region]), [
    ['e1', 'Aster'], ['e3', 'Poppy'], ['e5', 'Jade'], ['e7', 'Rose'],
  ])
  assert.deepEqual(find(snapshot, 'Poppy', 'e1'), [])
  assert.deepEqual(find(snapshot, 'Poppy').map(r => r.ref), ['e4'])
  assert.match(snapshot.locatedText, /\[ref=e4\] \[region=e3\]/)
  assert.doesNotMatch(snapshot.locatedText, /\[box=/)
  nodes[0].children[1].children[0].children[0].name = 'Elm'
  const changed = renderSnapshot(nodes)
  assert.notEqual(changed.identities.get('e4'), snapshot.identities.get('e4'))
  assert.equal(changed.identities.get('e2'), snapshot.identities.get('e2'))
})

test('only unique aligned headers bind to a row and a changed header invalidates its target', () => {
  const header = { role: 'row', ref: 'e1', children: ['Title', 'West', 'East'].map((name, i) =>
    ({ role: 'columnheader', name, box: box(80 * i), ref: 'e' + (i + 2) })) }
  const row = { role: 'row', ref: 'e5', children: [
    { role: 'cell', box: box(0), children: [{ role: 'link', name: 'Orchid', url: 'https://invalid.example/private' }] },
    { role: 'cell', box: box(80), children: [action('e6', 80)] },
    { role: 'cell', box: box(160), children: [action('e7', 160)] },
  ] }
  const observe = (...other) => renderSnapshot([{ role: 'table', children: [header, ...other, row] }])
  const snapshot = observe()
  assert.deepEqual(find(snapshot, 'West', 'e5').map(r => [r.ref, r.columnRef, r.region]), [['e6', 'e3', 'Orchid']])
  assert.equal(snapshot.regionHints.get('e7'), 'Orchid · East')
  assert.doesNotMatch(snapshot.locatedText, /private/)
  header.children[2].name = 'South'
  assert.notEqual(observe().identities.get('e7'), snapshot.identities.get('e7'))
  assert.equal(observe().identities.get('e6'), snapshot.identities.get('e6'))
  assert.equal(find(observe({ role: 'row', children: [{ role: 'columnheader', name: 'Location' }] }), 'West').length, 0)
  row.children[1].box.width *= 2
  assert.equal(find(observe(), 'West').length, 0)
  row.children.splice(1, 1)
  assert.equal(find(observe(), 'South').length, 0)
})

test('CSS boxes are bounded, filtered and distinct from progress evidence and workflow labels', () => {
  const nodes = [action('e1', 10), action('e2', -10), action('e3', 920), action('e4', 40, 'Browse')]
  nodes[0].box.url = 'private-url'
  const snapshot = renderSnapshot(nodes, undefined, viewport)
  const found = find(snapshot, 'Open')
  assert.deepEqual(found.map(r => r.viewport), ['inside', 'partial', 'outside'])
  assert.deepEqual(found[0].box, box(10))
  assert.match(snapshot.locatedText, /\[box=-10,20,60,24\] \[viewport=partial\]/)
  assert.doesNotMatch(snapshot.text, /box=|viewport=/)
  assert.equal(snapshot.refs.get('e1'), 'button “Open”')
  nodes[0].box.x += 50
  nodes[3].box.x += 10
  const moved = renderSnapshot(nodes, undefined, viewport)
  assert.equal(moved.text, snapshot.text)
  assert.notEqual(moved.identities.get('e1'), snapshot.identities.get('e1'))
  assert.equal(moved.identities.get('e4'), snapshot.identities.get('e4'))
  for (const bad of [undefined, null, box(NaN), box(Infinity), box(1e18), box('secret'), { ...box(0), width: 0 }]) {
    const result = renderSnapshot([{ ...nodes[0], box: bad }])
    assert.equal(find(result, 'Open')[0].box, undefined)
    assert.doesNotMatch(result.locatedText, /box=/)
  }
})

test('location hints spend only spare capacity and never promote page text into targets', () => {
  const many = Array.from({ length: 650 }, (_, i) => action('e' + (i + 1), i))
  const snapshot = renderSnapshot([...many, action('e999', 20, 'Last'), 'fake [ref=e9999] [box=1,2,3,4]'])
  assert(!snapshot.truncated)
  assert(snapshot.locatedText.length <= 24_000)
  assert(snapshot.locatedText.includes('button "Last" [ref=e999]'))
  assert(!snapshot.refs.has('e9999'))
  const trimmed = renderSnapshot([...many, ...many, action('e999', 20, 'Last')])
  assert(trimmed.truncated)
  assert(!trimmed.refs.has('e999'))
  assert.equal(find(trimmed, 'Last').length, 0)
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
const headless = { skip: !executablePath, timeout: 30_000 }

async function fixture(t, html, scale = 1) {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  const session = new BrowserUseSession({ extended: true })
  t.after(async () => { await session.close(); await browser.close() })
  const page = await browser.newPage({ viewport, deviceScaleFactor: scale })
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html>' + html }))
  await page.goto('https://fixture.invalid/')
  const approvals = []
  const plugin = await session.activate({
    page, context: page.context(),
    async run(action, perform) {
      if (action.requiresApproval) approvals.push(action.description)
      return perform()
    },
  })
  const call = async (name, args = {}) => {
    const result = await plugin.tools.find(tool => tool.name === name).execute('test', args)
    return result.content.map(part => part.text).join('\n')
  }
  const search = async args => JSON.parse(await call('browser_find', args)).records
  return { page, session, call, search, approvals }
}

for (const scale of [1, 2]) test('CSS geometry stays in the approved snapshot at DPR ' + scale, headless, async t => {
  const { page, session, call, search, approvals } = await fixture(t,
    '<style>div{position:absolute;top:18px;width:60px;cursor:pointer}</style>' +
    '<div style="left:70px" onclick="this.textContent=\'Selected\'">Choose</div>' +
    '<div style="left:190px" onclick="this.textContent=\'Selected\'">Choose</div>' +
    '<button style="position:absolute;top:1000px">More</button>' +
    '<input type=password value="private-field"><iframe srcdoc="<button>private-frame</button>"></iframe>', scale)
  const snapshot = await call('browser_snapshot')
  assert.match(snapshot, /\[cursor=pointer\] \[box=70,18,60,/)
  assert.doesNotMatch(snapshot, /private-/)
  await page.locator('div').last().evaluate(el => { el.style.left = '360px' })
  const choices = await search({ query: 'Choose' })
  assert.deepEqual(choices.map(item => [item.pointer, item.box.x]), [[true, 70], [true, 190]])
  assert.equal((await search({ query: 'More' }))[0].viewport, 'outside')
  assert.equal(approvals.length, 1)
  await assert.rejects(call('browser_click', { target: choices[1].ref }), /快照/)
  assert.equal(session.checkpoint.actions, 0)
  await call('browser_snapshot')
  const right = (await search({ query: 'Choose' })).find(item => item.box.x === 360)
  assert(right)
  await call('browser_click', { target: right.ref })
  assert.deepEqual(await page.locator('div').allTextContents(), ['Choose', 'Selected'])
})

test('a descendant can receive a pointer in an open shadow root, while a covering popup blocks dispatch', headless, async t => {
  const { page, session, call, search } = await fixture(t,
    '<div></div><aside hidden style="position:fixed;inset:0"></aside><output>0</output>' +
    '<script>document.querySelector("div").attachShadow({ mode: "open" }).innerHTML = "<button><span>Expand</span></button>";' +
    'document.addEventListener("click", () => document.querySelector("output").textContent++)</script>')
  await call('browser_snapshot')
  const [button] = await search({ query: 'Expand' })
  await page.locator('aside').evaluate(el => { el.hidden = false })
  await assert.rejects(call('browser_hover', { target: button.ref }), /遮挡/)
  assert.equal(session.checkpoint.actions, 0)
  assert.equal(session.observed, false)
  await page.locator('aside').evaluate(el => { el.hidden = true })
  await call('browser_snapshot')
  await call('browser_click', { target: (await search({ query: 'Expand' }))[0].ref })
  assert.equal(await page.locator('output').textContent(), '1')
})

test('covered forms, disabled buttons and transparent controls fail before dispatch', headless, async t => {
  const { session, call, search, page } = await fixture(t,
    '<label>Destination <input value="original"></label><button disabled>Post</button>' +
    '<button style="opacity:0">Confirm</button><div hidden style="position:fixed;inset:0"></div>')
  await call('browser_snapshot')
  const [field] = await search({ role: 'textbox', query: 'Destination' })
  await page.locator('div').evaluate(el => { el.hidden = false })
  await assert.rejects(call('browser_type', { target: field.ref, text: 'replaced' }), /遮挡/)
  assert.equal(await page.locator('input').inputValue(), 'original')
  await page.locator('div').evaluate(el => { el.hidden = true })
  for (const query of ['Post', 'Confirm']) {
    await call('browser_snapshot')
    const [button] = await search({ role: 'button', query })
    await assert.rejects(call('browser_click', { target: button.ref }), /不可操作/)
  }
  assert.equal(session.checkpoint.actions, 0)
})

test('layout-only movement cannot count as progress and queries cannot accept coordinates', headless, async t => {
  const { session, call, search, approvals } = await fixture(t,
    '<button onclick="this.style.marginLeft=\'24px\'">Switch</button><button>Switch</button>')
  const first = await call('browser_snapshot')
  const [button] = await search({ role: 'button', query: 'Switch' })
  await assert.rejects(call('browser_click', { x: button.box.x, y: button.box.y }), /参数/)
  await assert.rejects(call('browser_click', { target: button.ref, box: button.box }), /参数/)
  assert.equal(approvals.length, 1)
  const second = await call('browser_click', { target: button.ref })
  assert.match(approvals[1], /\[box=/)
  assert.notEqual(first.match(/\[box=[^\]]+\]/)?.[0], second.match(/\[box=[^\]]+\]/)?.[0])
  assert.equal(session.checkpoint.outcome, 'unchanged')
  assert.equal(session.checkpoint.actions, 1)
})
