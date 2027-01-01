import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { BrowserAgentPlugin } from '@solipaw/browser-use'
import { ObservationFreshness } from '../dist/verification/freshness.js'

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
const headless = { skip: !executablePath && process.env.SOLIPAW_TEST_BUNDLED !== '1', timeout: 30_000 }

async function fixture(t, options = {}) {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  const page = await browser.newPage()
  const calls = []
  const plugin = new BrowserAgentPlugin({
    extended: true, ...options,
    async connect() {
      return {
        page, context: page.context(),
        run(action, perform) {
          calls.push(action.name)
          return perform()
        },
      }
    },
    ready: async () => {}, current: () => true, beforeRequest() {}, extendedBudget: () => false,
    unverified: stale => new Error(stale ? 'Stale observation' : 'Unverified result'), release() {},
  })
  t.after(async () => { await plugin.close(); await browser.close() })
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html',
    body: '<section aria-label="Reservations"><button data-clicks="0" onclick="this.dataset.clicks++">Reserve</button>' +
      '<output>Draft</output></section><aside>Other</aside><span role="timer">12:00</span><span hidden>Private</span>',
  }))
  await page.goto('https://fixture.invalid/')
  const ext = await plugin.open(globalThis.AbortSignal.timeout(25_000), () => {})
  const call = (name, args = {}) => ext.tools.find(t => t.name === name).execute('test', args)
  const read = async args => (await call('browser_snapshot', args)).content[0].text
  return { page, calls, plugin, call, read }
}

test('one unchanged click blocks a second dispatch and a late failure invalidates delivery without an extra read', headless, async t => {
  const { page, calls, plugin, call, read } = await fixture(t)
  const click = text => call('browser_click', { target: text.match(/button "Reserve" \[ref=(\w+)\]/)[1] })
  const text = await read()
  await click(text)
  assert.equal(plugin.checkpoint.outcome, 'unchanged')
  await assert.rejects(click(await read()), /No visible progress/)
  assert.equal(await page.locator('button').getAttribute('data-clicks'), '1')
  assert.equal(plugin.checkpoint.blocked, 1)
  const observations = plugin.checkpoint.observations
  const approvals = calls.length
  await page.locator('output').evaluate(node => { node.textContent = 'Rejected: private-reason' })
  await assert.rejects(plugin.verifyFinal(), /Stale observation/)
  assert(!plugin.observed)
  assert(!plugin.available('browser_click'))
  assert.equal(plugin.checkpoint.observations, observations)
  assert.equal(calls.length, approvals)
  assert(!JSON.stringify(plugin.checkpoint).includes('private-reason'))
  assert.match(await read(), /Rejected/)
  await plugin.verifyFinal()
})

test('scoped observations ignore sibling updates and reject detached or changed regions', headless, async t => {
  const { page, plugin, read } = await fixture(t)
  const within = (await read()).match(/region "Reservations" \[ref=(\w+)\]/)[1]
  await read({ within })
  await page.locator('aside').evaluate(node => { node.textContent = 'Unrelated' })
  await plugin.verifyFinal()
  await page.locator('button').evaluate(node => { node.disabled = true })
  await assert.rejects(plugin.verifyFinal(), /Stale observation/)
  await read()
  await read({ within })
  await page.locator('section').evaluate(node => node.remove())
  await assert.rejects(plugin.verifyFinal(), /Stale observation/)
})

test('recovery rejects stale results and ignores timers, hidden text and focus changes', headless, async t => {
  const { page, plugin, read } = await fixture(t, { readOnly: true })
  await read()
  await page.locator('button').focus()
  await page.locator('[role=timer]').evaluate(node => { node.textContent = '12:01' })
  await page.locator('[hidden]').evaluate(node => { node.textContent = 'Private update' })
  await plugin.verifyFinal()
  await page.locator('[hidden]').evaluate(node => { node.hidden = false })
  await assert.rejects(plugin.verifyFinal(), /Stale observation/)
  await read()
  plugin.invalidate()
  await assert.rejects(plugin.verifyFinal(), /Unverified result/)
  await read()
  await page.reload()
  await assert.rejects(plugin.verifyFinal(), /Unverified result/)
})

test('shadow changes and invalidation during installation cannot leave a fresh watcher', headless, async t => {
  const { page } = await fixture(t)
  const tracker = new ObservationFreshness()
  await page.locator('aside').evaluate(node => {
    node.attachShadow({ mode: 'open' }).innerHTML = '<p role="status">Pending</p>'
  })
  await tracker.begin(page)
  assert(await tracker.current())
  await page.locator('aside p').evaluate(node => { node.textContent = 'Failed' })
  assert.equal(await tracker.current(), false)
  const starting = tracker.begin(page)
  tracker.clear()
  await starting
  assert.equal(await tracker.current(), false)
  await tracker.begin(page)
  await tracker.close()
  assert.equal(await tracker.current(), false)
})

test('a CSS-only alert becoming visible invalidates the result, unrelated layout updates do not', headless, async t => {
  const { page, plugin, read } = await fixture(t)
  await page.locator('aside').evaluate(node => {
    node.style.display = 'none'
    node.innerHTML = '<div role="alert">Rejected</div>'
  })
  const text = await read()
  assert(!text.includes('Rejected'))
  await page.locator('button').evaluate(node => { node.classList.add('decorated') })
  await plugin.verifyFinal()
  await page.locator('aside').evaluate(node => { node.style.display = 'block' })
  await assert.rejects(plugin.verifyFinal(), /Stale observation/)
})
