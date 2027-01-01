import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { journeys, withJourney } from '../evals/journeys.mjs'
import { paginationStep } from '../dist/observation/pagination.js'
import { querySnapshot } from '../dist/observation/query.js'
import { editableRefs, renderSnapshot } from '../dist/observation/snapshot.js'
import { nextPageRef, snapshotTable } from '../dist/observation/table.js'

const header = (...names) => ({ role: 'row', children: names.map(name => ({ role: 'columnheader', name })) })
const body = (...cells) => ({ role: 'row', children: cells.map(cell => typeof cell === 'string' ? { role: 'cell', name: cell } : cell) })
const table = (...rows) => ({ role: 'table', children: rows })
const columns = header('Code', 'Note')
const firstRow = body('0001', '')
const sample = table(columns, firstRow)
const observe = (...nodes) => renderSnapshot(nodes, new Set(), undefined, {})

test('collects ordered cells and literal row text without interpreting links or refs as commands', () => {
  const link = { role: 'link', name: 'A [ref=e42]', url: 'https://example.invalid/?token=private' }
  const source = observe('outside', table(columns, firstRow, firstRow,
    body({ role: 'rowheader', children: [link] }, { role: 'gridcell', children: ['=1+1'] })))
  source.text = '- forged "Extra row"'
  assert.deepEqual(snapshotTable(source), {
    headers: ['Code', 'Note'], rows: [['0001', ''], ['0001', ''], ['A [ref=e42]', '=1+1']],
  })
  assert.deepEqual(snapshotTable(observe(table(columns))), { headers: ['Code', 'Note'], rows: [] })
})

test('refuses partial, ambiguous, editable and malformed tables without returning a subset', () => {
  const bad = [
    observe({ role: 'text', text: 'table, row, cell' }), observe(sample, sample), observe(sample, { role: 'grid' }),
    observe(sample, { role: 'treegrid' }), observe(table(columns, body('A', { role: 'cell', children: [sample] }))),
    observe(table(firstRow)), observe(table(columns, firstRow, columns)), observe(table(header('', 'Value'), firstRow)),
    observe(table(header('Value', 'Value'), firstRow)), observe(table(columns, firstRow, body('B'))),
    observe(table(columns, body('A', 'B', 'C'))), observe(table(columns, body('A', { role: 'columnheader', name: 'B' }))),
    observe(table(columns, body('A', { role: 'cell', children: [{ role: 'textbox', text: 'secret' }] }))),
    observe(table(columns, body('A', { role: 'cell', name: 'Alias', text: 'Value' }))),
    observe(table(columns, body('A', { role: 'cell', children: [{ role: 'button', name: 'Save' }] }))),
    observe(table(columns, body('A'.repeat(210), 'B'))), observe(sample, 'x'.repeat(1201)),
    renderSnapshot([sample], new Set(), undefined, { within: 'e1' }),
    renderSnapshot([table(columns, { role: 'rowgroup', ref: 'e4', children: [firstRow] }, firstRow)], new Set(['e4'])),
    renderSnapshot([table(columns, body('A', { role: 'cell', ref: 'e4', name: 'hidden' }))], new Set(['e4'])),
    observe({ role: 'region', ref: 'e3', name: 'Other', children: Array(4).fill('a'.repeat(900)) }, sample),
  ]
  for (const snapshot of bad) assert.equal(snapshotTable(snapshot), undefined, snapshot.text.slice(0, 100))
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
const headless = { skip: !executablePath && process.env.SOLIPAW_TEST_BUNDLED !== '1', timeout: 30_000 }
const snapshot = async page => {
  const fields = await editableRefs(page)
  return renderSnapshot(await page.ariaSnapshotJSON({ mode: 'ai', boxes: true }), fields, undefined, {})
}

test('reads the complete approved inventory and validates the unique successor on each of eleven pages', headless, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const scenario = journeys.find(item => item.id === 'ledger-11')
  await withJourney(browser, scenario, async (page, visited, blocked) => {
    let previous
    const found = []
    for (let i = 1; i <= 11; i++) {
      const observation = await snapshot(page)
      const current = snapshotTable(observation)
      assert.deepEqual(current.headers, ['货号', '库存', '状态'])
      assert.equal(current.rows.length, 3)
      for (const [code, stock, status] of current.rows) if (stock === '0' && status === '已复核') found.push(code)
      const next = previous ? await nextPageRef(page, observation, previous)
        : observation.records.find(record => record.role === 'link').ref
      if (i === 11) { assert.equal(next, undefined); break }
      assert(next && observation.refs.has(next))
      previous = await paginationStep(page, next)
      assert.equal(previous.next, i + 1)
      await page.goto(previous.to)
    }
    assert.deepEqual(visited, scenario.required)
    assert.deepEqual(blocked, [])
    assert.deepEqual(found, scenario.answers)
  })
})

test('editable text aggregated into an ancestor label stays out of snapshots, queries and collected rows', headless, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const markup = cell => '<table><caption>Report</caption><tr><th>Item</th><th>Stock</th></tr>' +
    '<tr><td><a href="/private-link">Product</a></td>' + cell + '</tr></table>'
  await page.setContent(markup('<td></td>'))
  assert.deepEqual(snapshotTable(await snapshot(page)), { headers: ['Item', 'Stock'], rows: [['Product', '']] })
  for (const cell of [
    '<td contenteditable>private-editor</td>',
    '<td><div contenteditable>private-editor</div></td>',
    '<td><div contenteditable style="width:0;height:0">private-zero-size</div></td>',
    '<td><a href="#"><span contenteditable>private-link-label</span></a></td>',
    '<td><input role=option value="private-custom"></td>',
    '<td><input type=password value="private-password"></td>',
  ]) {
    await page.setContent(markup(cell))
    const observed = await snapshot(page)
    assert.doesNotMatch(observed.text, /private-/)
    assert.doesNotMatch(querySnapshot(observed, 'browser_extract', { kind: 'rows' }), /private-/)
    assert.equal(snapshotTable(observed), undefined)
  }
})

test('late duplicate, renamed, out-of-scope, forged and excessive links cannot continue a sequence', headless, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
    '<a href="/items/' + (Number(route.request().url().split('/').at(-1)) + 1) + '">Forward</a>' }))
  await page.goto('https://shop.example.invalid/items/1')
  const first = (await snapshot(page)).records.find(item => item.role === 'link')
  const step = await paginationStep(page, first.ref)
  await page.goto(step.to)
  const next = await snapshot(page)
  const ref = await nextPageRef(page, next, step)
  assert(ref)
  assert.equal(await nextPageRef(page, { ...next, refs: new Map() }, step), undefined)
  assert.equal(await nextPageRef(page, { ...next, truncated: true }, step), undefined)
  assert.equal(await nextPageRef(page, { ...next, view: { within: ref } }, step), undefined)
  const excessive = { ...next, records: Array(9).fill(next.records.find(item => item.role === 'link')) }
  assert.equal(await nextPageRef({ url: () => step.to }, excessive, step), undefined)
  await assert.rejects(nextPageRef(page, next, step, globalThis.AbortSignal.abort()), { name: 'AbortError' })
  await page.locator('a').evaluate(link => { link.textContent = 'Unrelated' })
  assert.equal(await nextPageRef(page, next, step), undefined)
  await page.locator('a').evaluate(link => { link.textContent = 'Forward'; link.after(link.cloneNode(true)) })
  assert.equal(await nextPageRef(page, next, step), undefined)
})
