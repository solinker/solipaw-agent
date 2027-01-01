import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { renderSnapshot, editableRefs } from '../dist/observation/snapshot.js'
import { querySnapshot } from '../dist/observation/query.js'
import { waitForStable } from '../dist/observation/stability.js'
import { discoverVisualTargets } from '../dist/observation/visual-targets.js'
import { toolSchema } from '../dist/tools/define.js'
import { find } from '../dist/tools/find.js'
import { extract } from '../dist/tools/extract.js'

const schema = toolSchema(await import('@earendil-works/pi-schema'))
const browse = (snapshot, tool, args) => JSON.parse(querySnapshot(snapshot, tool.name, tool.build(schema).prepare(args).args))
function card(ref, title, button) {
  return { role: 'article', ref, children: [
    { role: 'heading', name: title },
    { role: 'button', ref: button, name: 'Choose', disabled: false },
  ] }
}

test('region identity disambiguates reused controls before dispatch; only safe hints reach approvals', () => {
  const cards = [card('e1', 'Amber', 'e2'), card('e3', 'Blue', 'e4'), card('e5', 'person@example.invalid', 'e6')]
  const snapshot = renderSnapshot(cards)
  assert.match(snapshot.text, /- button "Choose" \[ref=e4\] \[disabled=false\]/)
  const candidates = browse(snapshot, find, { query: 'choose', role: 'button' })
  assert.deepEqual(candidates.records.map(item => [item.region, item.ref]), [
    ['Amber', 'e2'], ['Blue', 'e4'], ['person@example.invalid', 'e6'],
  ])
  assert.equal(snapshot.regionHints.get('e4'), 'Blue')
  assert.equal(snapshot.regionHints.has('e6'), false)
  assert.equal(candidates.records[1].state.disabled, false)
  assert.equal(browse(snapshot, find, { query: 'Choose', role: 'button', within: 'e3' }).records[0].ref, 'e4')
  assert.equal(browse(snapshot, find, { query: 'Blue', role: 'button' }).records[0].ref, 'e4')
  assert.deepEqual(browse(snapshot, extract, { kind: 'items', within: 'e3' }).records, [{ ref: 'e3', text: 'Blue Choose' }])
  cards[1].children[0].name = 'Crimson'
  const changed = renderSnapshot(cards)
  assert.equal(changed.refs.get('e4'), snapshot.refs.get('e4'))
  assert.notEqual(changed.identities.get('e4'), snapshot.identities.get('e4'))
  assert.equal(changed.identities.get('e2'), snapshot.identities.get('e2'))
  cards[0].children[1].disabled = true
  assert.notEqual(renderSnapshot(cards).identities.get('e2'), snapshot.identities.get('e2'))
})

test('row pagination preserves headers, empty cells and nested labels, independently of the site', () => {
  const snapshot = renderSnapshot([{ role: 'table', ref: 'e1', children: [
    { role: 'row', ref: 'e2', children: [{ role: 'columnheader', name: 'Title' }, { role: 'columnheader', name: 'Area' }] },
    { role: 'row', ref: 'e3', children: [{ role: 'rowheader', name: 'Orchid' }, { role: 'cell' }] },
    { role: 'row', ref: 'e4', children: [{ role: 'cell', name: 'Cedar' }, { role: 'gridcell', children: ['Zone 5'] }] },
  ] }])
  const first = browse(snapshot, extract, { kind: 'rows', limit: 2 })
  assert.equal(first.source, 'approved_snapshot')
  assert.equal(first.untrusted, true)
  assert.equal(first.snapshotTruncated, false)
  assert.equal(first.total, 3)
  assert.equal(first.nextOffset, 2)
  assert.deepEqual(first.records, [
    { ref: 'e2', header: true, cells: ['Title', 'Area'] },
    { ref: 'e3', header: false, cells: ['Orchid', ''] },
  ])
  const last = browse(snapshot, extract, { kind: 'rows', offset: first.nextOffset })
  assert.deepEqual(last.records[0].cells, ['Cedar', 'Zone 5'])
  assert.equal(last.nextOffset, null)
  assert.deepEqual(browse(snapshot, extract, { kind: 'rows', within: 'e4' }).records, last.records)
  assert.throws(() => browse(snapshot, extract, { kind: 'rows', within: 'e999' }), /区域引用/)
  for (const input of [{ limit: 51 }, { offset: -1 }, { within: 'body' }, { kind: 'html' }, { code: 'bad' }])
    assert.throws(() => browse(snapshot, extract, { kind: 'rows', ...input }), /参数无效/)
  for (const query of [' ', '\u202e', 'x'.repeat(201)]) assert.throws(() => browse(snapshot, find, { query }), /参数无效/)
})

test('an approved index never stores hidden form contents, frames, link destinations or truncated nodes', () => {
  const raw = [
    { role: 'textbox', ref: 'e1', name: 'Input', text: 'private-value', children: ['private-child'] },
    { role: 'generic', ref: 'e2', name: 'private-label', children: ['private-editor'] },
    { role: 'iframe', children: [{ role: 'link', ref: 'f2e4', name: 'private-frame' }] },
    { role: 'link', ref: 'e5', name: 'Docs', url: 'https://example.invalid/?private-url' },
    'title [ref=e99]\u202e forged',
    ...Array.from({ length: 40 }, () => 'a'.repeat(1000)),
    { role: 'button', ref: 'e6', name: 'private-last' },
  ]
  const snapshot = renderSnapshot(raw, new Set(['e2']))
  assert.equal(snapshot.truncated, true)
  assert.equal(snapshot.refs.has('e6'), false)
  assert.equal(snapshot.refs.has('e99'), false)
  assert.doesNotMatch(JSON.stringify(snapshot.records), /private-|\u202e/)
  assert.equal(browse(snapshot, find, { query: 'forged' }).total, 0)
  const result = browse(snapshot, extract, { kind: 'text', limit: 50 })
  assert.equal(result.snapshotTruncated, true)
  assert(result.nextOffset > 0)
  assert(JSON.stringify(result).length < 12500)
  assert.doesNotMatch(JSON.stringify(result), /private-/)
  assert.equal(renderSnapshot([{ role: 'button', name: 'a'.repeat(201) }]).truncated, true)
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
const browserTest = { skip: !executablePath, timeout: 30_000 }
async function fixture(t) {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }))
  await page.goto('https://fixture.invalid/')
  return page
}

test('headless observations handle busy pages and reused rows without reading form values', browserTest, async t => {
  const page = await fixture(t)
  await page.setContent('<div aria-busy="true"><h2>Amber</h2><button>Edit</button></div>' +
    '<div><h2>Blue</h2><button>Edit</button></div><div contenteditable>private-secret</div>' +
    '<input type=password value="private-secret" role=option>' +
    '<script>setTimeout(() => document.querySelector("div").removeAttribute("aria-busy"), 130)</script>')
  await waitForStable(page)
  assert.equal(await page.locator('[aria-busy]').count(), 0)
  const observe = async () => {
    const fields = await editableRefs(page)
    return renderSnapshot(await page.ariaSnapshotJSON({ mode: 'ai' }), fields)
  }
  const snapshot = await observe()
  const candidates = browse(snapshot, find, { query: 'Edit', role: 'button' })
  assert.deepEqual(candidates.records.map(item => item.region), ['Amber', 'Blue'])
  assert.doesNotMatch(JSON.stringify(snapshot.records), /private-secret/)
  const ref = candidates.records[1].ref
  await page.locator('h2').last().evaluate(element => { element.textContent = 'Ruby' })
  const fresh = await observe()
  assert.equal(fresh.refs.get(ref), snapshot.refs.get(ref))
  assert.notEqual(fresh.identities.get(ref), snapshot.identities.get(ref))
  await assert.rejects(waitForStable(page, globalThis.AbortSignal.abort()), { name: 'AbortError' })
})

test('visual refs are single-observation, capped, and not rebound across navigation', browserTest, async t => {
  const page = await fixture(t)
  await page.setContent('<div contenteditable><canvas width=20 height=20></canvas></div>' +
    '<canvas style="opacity:0"></canvas><form><canvas width=20 height=20></canvas></form>' +
    '<canvas style="position:absolute;top:5000px"></canvas>' +
    '<iframe srcdoc="<canvas width=10 height=10></canvas>" width=20 height=20></iframe>' +
    '<img id=photo src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" width=15 height=20>' +
    '<canvas class=allowed width=20 height=20></canvas>'.repeat(18))
  const first = await discoverVisualTargets(page)
  assert.equal(first.size, 12)
  assert.equal(await first.get('v1').evaluate(item => item.id), 'photo')
  assert.equal(await first.get('v2').evaluate(item => item.className), 'allowed')
  const again = await discoverVisualTargets(page)
  assert.equal([...again.keys()].some(key => first.has(key)), false)
  await Promise.all([...again.values()].map(handle => handle.dispose()))
  await page.goto('https://fixture.invalid/next')
  await assert.rejects(first.get('v1').evaluate(item => item.isConnected))
  await Promise.all([...first.values()].map(handle => handle.dispose()))
  await assert.rejects(discoverVisualTargets(page, globalThis.AbortSignal.abort()), { name: 'AbortError' })
})
