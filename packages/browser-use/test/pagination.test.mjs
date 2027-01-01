import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { continuesPagination, paginationStep, samePaginationStep } from '../dist/observation/pagination.js'

const origin = 'https://read.example.invalid'
const inspect = (from, href, resolved = URL.parse(href, from)?.href) => {
  const frame = {}
  const handle = { ownerFrame: async () => frame, evaluate: async () => ({ href, resolved, label: 'Next' }), dispose: async () => {} }
  return paginationStep({
    url: () => from, mainFrame: () => frame, getByRef: () => ({ elementHandle: async () => handle }),
  }, 'e1')
}

test('host pins exactly one numeric successor and preserves filters byte for byte', async () => {
  const first = await inspect(origin + '/ledger/9?k=%2F&sort=a+b', '10?k=%2F&sort=a+b')
  assert.equal(first.kind, 'path')
  assert.equal(first.next, 10)
  assert.equal(first.to, origin + '/ledger/10?k=%2F&sort=a+b')
  assert(Object.isFrozen(first))
  assert(samePaginationStep(first, await inspect(first.from, first.href)))
  assert(!samePaginationStep(first, await inspect(first.from, first.to)))
  assert(!samePaginationStep(first, undefined))
  const second = await inspect(first.to, '11?k=%2F&sort=a+b')
  assert(continuesPagination(first, second))
  assert(!continuesPagination(first, { ...second, labelDigest: 'changed' }))
  assert(!continuesPagination(second, first))
  assert(!continuesPagination(first, { ...second, to: origin + '/ledger/999' }))
  const query = await inspect(origin + '/items?key=?page=8&page=1&x=A%20B', '?key=?page=8&page=2&x=A%20B')
  assert.equal(query.kind, 'query')
  assert.equal(query.to, origin + '/items?key=?page=8&page=2&x=A%20B')
  assert.equal(query.current, 1)
  assert(continuesPagination(query, await inspect(query.to, '?key=?page=8&page=3&x=A%20B')))
  assert(!continuesPagination(query, await inspect(origin + '/items?page=2', '?page=3')))
})

test('ambiguous, skipping, noncanonical, cross-origin and forged destinations fail closed', async () => {
  for (const [from, to] of [
    ['/a/1', '/b/2'], ['/a/1', '/a/3'], ['/a/2', '/a/1'], ['/a/01', '/a/2'], ['/a/0', '/a/1'],
    ['/a/1#anchor', '/a/2'], ['/a/1', '/a/2#anchor'], ['/a/1?sort=X', '/a/2?sort=Y'],
    ['/a?page=1&tag=Z', '?tag=Z&page=2'], ['/a?page=1', '?page=2&tag=Y'], ['/a?page=1', '?page=02'],
    ['/a?page=1&page=2', '?page=1&page=3'], ['/a?PAGE=1&page=2', '?PAGE=1&page=3'],
    ['/a?%70age=1&page=2', '?%70age=1&page=3'], ['/a?cursor=1', '?cursor=2'], ['/a/1?page=1', '/a/2?page=1'],
    ['/a/9007199254740991', '/a/9007199254740992'], ['/a/1', '//read.example.invalid/a/2'],
    ['/a/1', 'http://read.example.invalid/a/2'], ['/a/1', 'https://read.example.invalid:456/a/2'],
    ['/a/1', 'https://other.example.invalid/a/2'], ['/a/1', 'https://user@read.example.invalid/a/2'],
    ['/a/1', 'javascript:void(0)'], ['/a/1', '/a/2\n'],
  ]) assert.equal(await inspect(origin + from, to), undefined, from + ' → ' + to)
  assert.equal(await inspect(origin + '/a/1', '/wrong', origin + '/a/2'), undefined)
  assert.equal(await inspect('file:///a/1', '2'), undefined)
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
test('only an unambiguous ordinary link on the current main document survives approval', {
  skip: !executablePath && process.env.SOLIPAW_TEST_BUNDLED !== '1', timeout: 20_000,
}, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain', '--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ serviceWorkers: 'block' })
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
    '<a href="2">Catalog</a><button>Next</button><iframe srcdoc="<a href=2>Inner</a>"></iframe>' }))
  await page.goto(origin + '/ledger/1')
  const snapshot = (await page.ariaSnapshotJSON({ mode: 'ai' }))[0].children
  const ref = snapshot.find(node => node.role === 'link').ref
  const element = page.getByRef(ref)
  const step = await paginationStep(page, ref)
  assert.equal(step.to, origin + '/ledger/2')
  assert.equal(await paginationStep(page, snapshot.find(node => node.role === 'button').ref), undefined)
  assert.equal(await paginationStep(page, 'not-a-ref'), undefined)
  await element.evaluate(node => node.setAttribute('href', '/ledger/2'))
  assert(!samePaginationStep(step, await paginationStep(page, ref)))
  await element.evaluate(node => node.setAttribute('href', '/ledger/3'))
  assert.equal(await paginationStep(page, ref), undefined)
  await element.evaluate(node => node.setAttribute('href', '2'))
  await element.evaluate(node => { node.textContent = 'Different' })
  assert(!samePaginationStep(step, await paginationStep(page, ref)))
  await element.evaluate(node => { node.textContent = 'Catalog' })
  for (const name of ['target', 'download', 'ping', 'onclick', 'onmouseenter', 'attributionsrc', 'hidden', 'inert']) {
    await element.evaluate((node, key) => node.setAttribute(key, ''), name)
    assert.equal(await paginationStep(page, ref), undefined, name)
    await element.evaluate((node, key) => node.removeAttribute(key), name)
  }
  await element.evaluate(node => node.after(node.cloneNode(true)))
  assert.equal(await paginationStep(page, ref), undefined)
  await element.evaluate(node => node.nextElementSibling.remove())
  assert(samePaginationStep(step, await paginationStep(page, ref)))
  const innerRef = snapshot.find(node => node.role === 'iframe').children.find(node => node.role === 'link').ref
  assert.equal(await paginationStep(page, innerRef), undefined)
  await assert.rejects(paginationStep(page, ref, globalThis.AbortSignal.abort()), { name: 'AbortError' })
})

test('an approved page sequence rechecks the href and navigates without dispatching a page click', {
  skip: !executablePath && process.env.SOLIPAW_TEST_BUNDLED !== '1', timeout: 20_000,
}, async t => {
  const { BrowserUseSession } = await import('@solipaw/browser-use')
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain', '--disable-background-networking'] })
  const session = new BrowserUseSession({ extended: true })
  t.after(async () => { await session.close(); await browser.close() })
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const visits = []
  await page.route('**/*', route => {
    if (!route.request().isNavigationRequest()) return route.abort()
    visits.push(route.request().url())
    return route.fulfill({ contentType: 'text/html', body:
      '<a href="/items/2">Continue</a><script>document.addEventListener("click", e => { e.preventDefault(); location.href="/wrong" })</script>' })
  })
  await page.goto(origin + '/items/1')
  let change = true
  let dispatches = 0
  const extension = await session.activate({
    page, context: page.context(),
    beforeDispatch() { dispatches++ },
    async run(action, perform) {
      if (action.name === 'browser_snapshot') return perform()
      assert.equal(action.pagination?.to, origin + '/items/2')
      if (change) await page.locator('a').evaluate(link => { link.href = '/items/4' })
      return perform(() => true)
    },
  })
  const call = (name, args) => extension.tools.find(tool => tool.name === name).execute('test', args)
  async function advance() {
    const result = await call('browser_snapshot', {})
    const target = result.content[0].text.match(/link "Continue" \[ref=(\w+)\]/)[1]
    return call('browser_click', { target })
  }
  await assert.rejects(advance(), /重新读取/)
  assert.equal(dispatches, 0)
  assert.deepEqual(visits, [origin + '/items/1'])
  change = false
  await page.locator('a').evaluate(link => { link.href = '/items/2' })
  await advance()
  assert.equal(dispatches, 1)
  assert.deepEqual(visits, [origin + '/items/1', origin + '/items/2'])
})
