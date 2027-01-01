import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { BrowserUseSession } from '@solipaw/browser-use'
import { PageHistory } from '../dist/context/pages.js'
import { compactBrowserContext } from '../dist/context/compact.js'
import { renderSnapshot } from '../dist/observation/snapshot.js'
import { planRead } from '../dist/observation/region.js'

const source = new URL('https://history.example.invalid/private-path?k=do-not-send#anchor')
function remember(pages, url, nodes, partial = false) {
  const page = renderSnapshot(nodes)
  const text = 'Untrusted page data from ' + url.origin + '\n' + page.locatedText
  pages.remember(url, text, page.records, partial || page.truncated)
  return text
}

const result = (toolCallId, text, toolName = 'browser_snapshot') => ({
  role: 'toolResult', toolCallId, toolName, content: [{ type: 'text', text }],
})

test('journeys retain ordered, untrusted table evidence, hidden fields stay hidden, and the current ref survives', () => {
  const pages = new PageHistory()
  const row = (role, cells) => ({ role: 'row', children: cells.map(name => ({ role, name })) })
  const earlier = remember(pages, source, [
    { role: 'table', ref: 'e1', children: [
      row('columnheader', ['Item', 'A', 'B', 'C']),
      row('cell', ['Lane', '', '0', '0']),
      { role: 'row', children: [{ role: 'cell', name: 'Menu', children: [
        { role: 'button', name: 'Open', ref: 'e4', disabled: true },
      ] }] },
    ] },
    { role: 'textbox', name: 'Memo', text: 'never-export', ref: 'e5' },
    { role: 'iframe', children: [{ role: 'text', text: 'inside-frame' }] },
  ], true)
  const original = result('a', earlier, 'browser_click')
  original.content.unshift({ type: 'text', text: 'Action dispatched.' })
  const query = result('b', 'approved query', 'browser_find')
  const failure = { ...result('c', earlier), isError: true }
  const last = result('d', 'current [ref=f3e6]')
  const messages = [original, query, failure, last]
  const compact = () => compactBrowserContext(messages, Infinity, true, pages)
  assert.deepEqual(compact(), messages)
  remember(pages, new URL('#elsewhere', source), [])
  assert.equal(pages.count, 1)
  remember(pages, new URL('?page=2', source), [{ role: 'button', ref: 'f3e6', name: 'Next' }])
  assert.equal(pages.count, 2)
  const projected = compact()
  const text = projected[0].content.at(-1).text
  assert.equal(projected[0].toolCallId, 'a')
  assert.match(text, /Earlier untrusted page from https:\/\/history.example.invalid /)
  assert(text.includes('header ["Item","A","B","C"]\nrow ["Lane","","0","0"]'))
  assert.match(text, /button "Open" disabled=true/)
  assert.match(text, /Snapshot truncated/)
  assert.doesNotMatch(text, /private-path|do-not-send|never-export|inside-frame|\[ref=|\[box=/)
  assert.equal(original.content.at(-1).text, earlier)
  assert.deepEqual(projected.slice(1), messages.slice(1))
  assert.deepEqual(compactBrowserContext(projected, Infinity, true, pages), projected)
  pages.clear()
  assert.equal(pages.count, 0)
  assert.deepEqual(compact(), messages)
})

test('the page index is bounded and a prefixed container must belong to the approved snapshot', () => {
  const pages = new PageHistory()
  const nodes = [{ role: 'article', ref: 'f2e5', children: [{ role: 'button', name: 'Inspect', ref: 'f2e6' }] }]
  const snapshot = renderSnapshot(nodes)
  assert.equal(planRead({ within: 'f2e5' }, snapshot).root.ref, 'f2e5')
  assert.throws(() => planRead({ within: 'e5' }, snapshot))
  assert.throws(() => planRead({ within: 'f2e6' }, snapshot))
  let first
  for (let i = 0; i < 25; i++) {
    const text = remember(pages, new URL('/' + i, source), [...nodes, { role: 'paragraph', text: String(i) }])
    first ??= text
    assert(pages.previous(text))
  }
  assert.equal(pages.count, 24)
  assert.equal(pages.previous(first), undefined)
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
test('a scoped read after main-document navigation accepts only the current authorized container', {
  skip: !executablePath, timeout: 30_000,
}, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain', '--disable-background-networking'] })
  const session = new BrowserUseSession({ extended: true, allowed: name => name === 'browser_snapshot' })
  t.after(async () => { await session.close(); await browser.close() })
  const page = await browser.newPage({ serviceWorkers: 'block' })
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
    '<section aria-label="Report"><p>Authorized item</p><iframe srcdoc="<p>hidden child frame</p>"></iframe></section><p>Outside</p>' }))
  await page.goto('https://one.example.invalid/start')
  let grants = 0
  const plugin = await session.activate({ page, context: page.context(), async run(_, perform) { grants++; return perform() } })
  const read = async (args = {}) => (await plugin.tools[0].execute('step', args)).content.at(-1).text
  const container = text => text.match(/region "Report" \[ref=((?:f\d+)?e\d+)\]/)?.[1]
  const old = container(await read())
  assert(old)
  await page.goto('https://two.example.invalid/report')
  const current = container(await read())
  assert(current)
  if (old !== current) await assert.rejects(read({ within: old }))
  await assert.rejects(read({ within: 'f999e999' }))
  const partial = await read({ within: current })
  assert.match(partial, /Authorized item/)
  assert.doesNotMatch(partial, /Outside|hidden child frame/)
  assert.equal(session.pagesObserved, 2)
  assert.equal(grants, 3)
})
