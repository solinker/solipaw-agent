import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { BrowserUseSession, browserTools } from '@solipaw/browser-use'
import { renderSnapshot } from '../dist/observation/snapshot.js'
import { querySnapshot } from '../dist/observation/query.js'
import { checkPrefix, planRead } from '../dist/observation/region.js'

const read = 'browser_snapshot'
const compact = (nodes, view = {}, fields = new Set()) => renderSnapshot(nodes, fields, undefined, view)
const paragraph = i => ({ role: 'paragraph', ref: 'e' + (i + 2), text: 'Line ' + i + ' of the dispatch schedule' })
const next = text => Number(text.match(/\[Continue snapshot nextOffset=(\d+)\]/)?.[1])
const ref = (text, name) => {
  const line = text.split('\n').find(line => line.includes('"' + name + '" [ref='))
  const value = line?.match(/\[ref=(e\d+)\]/)?.[1]
  assert(value, name)
  return value
}

test('only activated desktop chat accepts region and continuation arguments', async () => {
  const properties = tools => tools.find(tool => tool.name === read).parameters.properties
  assert.deepEqual(Object.keys(properties(await browserTools())), [])
  assert.deepEqual(Object.keys(properties(await browserTools(true))).sort(), ['offset', 'within'])
  for (const config of [{}, { extended: true, readOnly: true }]) {
    const session = new BrowserUseSession(config)
    assert.deepEqual(Object.keys(properties(await session.entryTools())), [])
    const context = {}
    const page = { on() {}, off() {}, context: () => context, url: () => 'https://fixture.invalid/', isClosed: () => false }
    const plugin = await session.activate({ context, page, run: () => assert.fail('unapproved') })
    const snapshot = plugin.tools.find(tool => tool.name === read)
    assert.deepEqual(Object.keys(properties(plugin.tools)), [])
    await assert.rejects(snapshot.execute('scope', { within: 'e1' }), /参数/)
    await session.close()
  }
})

test('only anonymous wrappers and identical passive siblings compact, preserving roles, states, repetitions and privacy', () => {
  const repeat = { role: 'paragraph', text: 'same' }
  const records = [
    { role: 'generic', ref: 'e1', children: [{ role: 'heading', name: 'Title', ref: 'e2' }] },
    { role: 'generic', ref: 'e3', cursor: 'pointer', children: ['Card'] },
    { role: 'generic', ref: 'e4', expanded: false, children: ['Menu'] },
    { ...repeat, ref: 'e5' }, { ...repeat, ref: 'e6' }, { ...repeat, ref: 'e7', cursor: 'pointer' },
    { role: 'button', name: 'Next', ref: 'e8', text: 'Next' }, { role: 'button', name: 'Next', ref: 'e9' },
    { role: 'generic', ref: 'e10', children: ['editor-private'] },
    { role: 'iframe', ref: 'e11', children: ['frame-private'] },
    { role: 'textbox', ref: 'e12', text: 'value-private' },
    { role: 'paragraph', ref: 'e13', text: 'x'.repeat(1200) + 'a' },
    { role: 'paragraph', ref: 'e14', text: 'x'.repeat(1200) + 'b' },
  ]
  const result = compact(records, {}, new Set(['e10']))
  assert(!result.refs.has('e1'))
  assert.deepEqual([...result.refs.keys()], ['e2','e3','e4','e7','e8','e9','e10','e12','e13','e14'])
  assert.doesNotMatch(JSON.stringify(result), /private/)
  assert.match(result.locatedText, /\[cursor=pointer\]/)
  assert.match(result.locatedText, /\[expanded=false\]/)
  assert.match(result.locatedText, /\[repeated=2\]/)
  assert.equal(result.locatedText.match(/"Next"/g).length, 2)
  assert.equal(JSON.parse(querySnapshot(result, 'browser_extract', { kind: 'text' })).records.find(item => item.repeated).repeated, 2)
})

test('bounded pages retain the ancestor path and each payload once, rejecting stale prefixes and invented offsets', () => {
  const children = Array.from({ length: 1380 }, (_, i) => paragraph(i))
  const nodes = [{ role: 'main', ref: 'e1', children }]
  let snapshot = compact(nodes)
  const first = snapshot
  const seen = []
  for (let n = 0; n < 8; n++) {
    assert(snapshot.locatedText.length <= 24000)
    assert.equal(snapshot.records[0].end, snapshot.records.length)
    seen.push(...snapshot.records.slice(1).map(record => record.text))
    const offset = next(snapshot.locatedText)
    if (!offset) break
    const plan = planRead({ offset }, snapshot)
    snapshot = compact(nodes, plan.view)
    checkPrefix(snapshot, plan)
    assert(snapshot.truncated)
    assert(!snapshot.refs.has('e2'))
  }
  assert.deepEqual(seen, children.map(child => child.text))
  const offset = next(first.locatedText)
  assert.throws(() => planRead({ offset: offset + 1 }, first))
  assert.throws(() => planRead({ within: 'e1', offset }, first))
  children[2].text = 'Changed'
  assert.throws(() => checkPrefix(compact(nodes, { offset }), planRead({ offset }, first)), /失效/)
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
const headless = { skip: !executablePath, timeout: 30_000 }

async function fixture(t, html) {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  let allowed = true
  const session = new BrowserUseSession({ extended: true, allowed: () => allowed })
  t.after(async () => { await session.close(); await browser.close() })
  const page = await browser.newPage()
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: html }))
  await page.goto('https://fixture.invalid/')
  const fullReads = t.mock.method(page, 'ariaSnapshotJSON')
  const approvals = []
  const gate = {}
  const plugin = await session.activate({
    context: page.context(), page,
    async run(action, perform) {
      if (action.requiresApproval) approvals.push(action)
      await gate.before?.(action)
      return perform()
    },
  }, { vision: true })
  const call = async (name, args = {}) => {
    const result = await plugin.tools.find(tool => tool.name === name).execute('fixture', args)
    return result.content.map(part => part.text).join('\n')
  }
  return { page, session, approvals, gate, call, fullReads, revoke() { allowed = false } }
}

test('a folded region expands live in isolation with no dropped controls, stale refs or visual targets', headless, async t => {
  const f = await fixture(t, '<section aria-label="Notes">' +
    Array.from({ length: 125 }, (_, i) => '<p>Update ' + i + '</p>').join('') +
    '</section><button>Outside</button><canvas style="position:fixed;right:0;top:0" width="30" height="20"></canvas>')
  const full = await f.call(read)
  assert.match(full, /\[collapsed\]/)
  assert.doesNotMatch(full, /Update 75/)
  const within = ref(full, 'Notes')
  const outside = ref(full, 'Outside')
  const initial = f.fullReads.mock.callCount()
  assert(initial >= 1)
  assert(f.session.available('browser_ocr'))
  const first = JSON.parse(await f.call('browser_extract', { kind: 'text' }))
  assert(first.snapshotTruncated)
  assert(first.records.some(entry => entry.folded))
  for (const bad of [{ within: 'body' }, { within: 'f1e2' }, { within: 'e9999' }, { within: outside },
    { within, target: 'a' }, { within, offset: 1 }, { within, offset: -2 }, { within, offset: 1.25 }])
    await assert.rejects(f.call(read, bad))
  await assert.rejects(f.call('browser_click', { target: within }))
  assert.equal(f.approvals.length, 1)
  await f.page.locator('section').evaluate(el => {
    el.innerHTML = '<p>Live entry</p><input value="private-input"><div contenteditable>private-note</div>' +
      '<input role=option value="private-role">' +
      '<button onclick="this.textContent=\'Saved\'">Save</button>'
  })
  const local = await f.call(read, { within })
  assert.match(local, /Live entry/)
  assert.doesNotMatch(local, /private-|Outside|Visual regions/)
  assert.equal(f.session.available('browser_ocr'), false)
  assert.equal(f.session.available('browser_screenshot'), false)
  assert.deepEqual(f.approvals[1].details().args, { within })
  const lookup = JSON.parse(await f.call('browser_find', { query: 'Outside' }))
  assert.equal(lookup.total, 0)
  assert.equal(lookup.snapshotWithin, within)
  await assert.rejects(f.call('browser_click', { target: outside }))
  const after = await f.call('browser_click', { target: ref(local, 'Save') })
  assert.match(after, /Saved/)
  assert.doesNotMatch(after, /private-|Outside/)
  assert.equal(f.fullReads.mock.callCount(), initial)
  assert.equal(f.session.checkpoint.actions, 1)
  assert.equal(f.session.checkpoint.observations, 3)
  assert.equal(f.approvals.length, 4)
  assert.match(await f.call(read), /Outside/)
})

test('a detached region cannot widen the verification read or be reused following a handoff', headless, async t => {
  const f = await fixture(t, '<article><h2>Schedule</h2><button onclick="this.parentElement.remove()">Close</button></article><p>Outside</p>')
  const within = (await f.call(read)).match(/article \[ref=(e\d+)\]/)[1]
  const button = ref(await f.call(read, { within }), 'Close')
  const count = f.fullReads.mock.callCount()
  await assert.rejects(f.call('browser_click', { target: button }), /verify/)
  assert.equal(f.session.checkpoint.uncertain, 1)
  assert.equal(f.session.observed, false)
  assert.equal(f.fullReads.mock.callCount(), count)
  await assert.rejects(f.call(read, { within }))
  assert.match(await f.call(read), /Outside/)
  f.session.invalidate()
  await assert.rejects(f.call(read, { within }))
})

test('a revoked page grant or changed prefix cannot deliver a continuation', headless, async t => {
  const f = await fixture(t, '<main>' + Array.from({ length: 700 }, (_, i) => '<p>Item ' + i + ' awaiting inspection</p>').join('') + '</main>')
  const offset = next(await f.call(read))
  assert(offset)
  f.gate.before = () => f.page.locator('p').first().evaluate(el => { el.textContent = 'Changed' })
  await assert.rejects(f.call(read, { offset }), /失效/)
  assert(!f.session.observed)
  f.gate.before = undefined
  const fresh = await f.call(read)
  const within = fresh.match(/main \[ref=(e\d+)\]/)[1]
  const count = f.fullReads.mock.callCount()
  f.gate.before = f.revoke
  await assert.rejects(f.call(read, { within }), /不可用/)
  assert.equal(f.fullReads.mock.callCount(), count)
})

test('a long table continues at a complete row, including identical values and cells', () => {
  const rows = Array.from({ length: 380 }, (_, i) => ({ role: 'row', ref: 'e' + (i + 2), children: [
    { role: 'rowheader', name: 'Label ' + i }, { role: 'cell', name: 'Ready' }, { role: 'cell', name: 'Ready' },
  ] }))
  const tree = [{ role: 'table', ref: 'e1', children: rows }]
  const names = []
  let result = compact(tree)
  while (true) {
    assert(result.locatedText.length <= 24_000)
    for (const [i, item] of result.records.entries()) {
      if (item.role !== 'row') continue
      assert.equal(item.end - i, 4)
      names.push(result.records[i + 1].name)
    }
    if (!result.nextOffset) break
    assert(result.nextOffset > (result.view.offset ?? 0))
    const plan = planRead({ offset: result.nextOffset }, result)
    result = compact(tree, plan.view)
    checkPrefix(result, plan)
  }
  assert.deepEqual(names, rows.map(row => row.children[0].name))
})

test('a scope cannot include an iframe or hidden field, and a replaced root does not grant access to its replacement', headless, async t => {
  const f = await fixture(t, '<section aria-label="Panel"><button>Save</button>' +
    '<iframe srcdoc="<button>frame-hidden</button>"></iframe><input value="value-hidden"></section>')
  const within = ref(await f.call(read), 'Panel')
  assert.doesNotMatch(await f.call(read, { within }), /frame-hidden|value-hidden/)
  f.gate.before = () => f.page.locator('section').evaluate(node => {
    const replacement = node.cloneNode(false)
    replacement.textContent = 'Changed'
    node.replaceWith(replacement)
  })
  await assert.rejects(f.call(read, { within }), /快照/)
  assert.equal(f.session.observed, false)
  await assert.rejects(f.call('browser_find', { query: 'Changed' }))
})
