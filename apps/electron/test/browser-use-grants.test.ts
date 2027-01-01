import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { chromium } from 'playwright-core'
import { pageControl, type BrowserControl, type BrowserProgress } from '@solipaw/api/desktop'
import { BrowserTask } from '../src/core/agent/browser-task'
import { PaginationGrant, pageLimit } from '../src/core/agent/pagination-grant'

const origin = 'https://fixture.invalid'
const url = (n: number) => origin + '/ledger/' + n
const step = (n: number) => ({
  from: url(n), to: url(n + 1), href: url(n + 1), current: n, next: n + 1, kind: 'path' as const, labelDigest: 'stable',
})

test('each approved page turn needs exactly one destination commit and verification, and expires at the cap', () => {
  const first = step(1)
  const grant = new PaginationGrant(first)
  assert.equal(grant.permits(step(2)), false)
  for (let n = 1; n <= pageLimit; n++) {
    const current = n === 1 ? first : step(n)
    assert(grant.dispatch(current))
    assert(!grant.permits(step(n + 1)))
    assert(!grant.canVerify(current.to))
    assert(grant.arrive(current.to))
    assert(!grant.canVerify(current.from))
    assert(!grant.permits(step(n + 1)))
    assert.equal(grant.verified(current.to), n < pageLimit)
    assert.equal(grant.progress.remaining, pageLimit - n)
    assert(!grant.canVerify(current.to))
  }
  assert(!grant.permits(step(pageLimit + 1)))
})

test('external control rejects every task-grant operation', () => {
  const control = { action: 'approve', scope: 'local', id: randomUUID(), replyId: randomUUID(), requestId: randomUUID() }
  assert(pageControl.safeParse(control).success)
  for (const key of ['grantPagination', 'grantWaiting', 'extendBudget', 'trustReads'])
    assert(!pageControl.safeParse({ ...control, [key]: true }).success)
  assert(!pageControl.safeParse({ ...control, action: 'revokeGrant' }).success)
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
const headless = { skip: !executablePath && process.env.SOLIPAW_TEST_BUNDLED !== '1', timeout: 30_000 }

async function fixture(t: TestContext, options: { redirect?: boolean; readOnly?: boolean; external?: boolean } = {}) {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  const page = await browser.newPage()
  await page.route('**/*', route => {
    const here = route.request().url()
    if (options.redirect && here === url(2))
      return route.fulfill({ contentType: 'text/html', body: '<script>location.replace("/other")</script>' })
    const n = Number(here.split('/').at(-1))
    return route.fulfill({ contentType: 'text/html', body: '<p>Ready</p><h1>Receipt ' + n +
      '</h1><a href="' + url(n + 1) + '">Advance</a><button onclick="this.textContent=\'Saved\'">Save</button>' })
  })
  await page.goto(url(1))
  const abort = new AbortController()
  const task = new BrowserTask(() => abort.abort(), async () => ({
    page, context: page.context(), lock: () => () => {}, valid: () => !page.isClosed(), release() {},
  }), () => true, undefined, options.external ? {} : { startChat() {}, record: true, readOnly: options.readOnly })
  t.after(async () => { await task.close(); await browser.close() })
  const ids = { scope: 'local', id: randomUUID(), replyId: randomUUID() }
  const control = (action: BrowserControl['action'], requestId?: string) => task.control({ ...ids, action, requestId })
  const approvals: BrowserProgress[] = []
  const events: BrowserProgress[] = []
  let approveWait = false
  await task.open(abort.signal, event => {
    events.push(event)
    if (event.phase !== 'approval') return
    approvals.push(event)
    const permit = { ...ids, action: 'approve' as const, requestId: event.requestId }
    assert(!task.control({ ...permit, grantPagination: true, grantWaiting: true }))
    assert(!task.control({ ...permit, grantPagination: true, requestId: randomUUID() }))
    if (!event.paginationOffer) assert(!task.control({ ...permit, grantPagination: true }))
    if (!event.canTrustWait) assert(!task.control({ ...permit, grantWaiting: true }))
    assert(task.control({ ...permit, ...(event.paginationOffer && { grantPagination: true as const }),
      ...(event.canTrustWait && approveWait && { grantWaiting: true as const }) }))
    assert(!task.control(permit))
  })
  const click = (snapshot: string, role = 'link') => {
    const target = snapshot.match(new RegExp(role + ' "[^"]+" \\[ref=(\\w+)\\]'))?.[1]
    assert(target)
    return task.call('browser_click', { target })
  }
  return { page, task, events, approvals, click, control,
    read: () => task.call('browser_snapshot', {}),
    wait: () => { approveWait = true; return task.call('browser_wait_for', { text: 'Ready', timeoutMs: 200 }) } }
}

test('the wait grant covers subsequent reads and waits only, with immediate revocation and no automatic writes', headless, async t => {
  const { wait, read, click, approvals, control, events } = await fixture(t)
  await read()
  await wait()
  await wait()
  const snapshot = await read()
  assert.equal(approvals.length, 2)
  const grant = events.at(-1)?.readGrant
  assert(grant?.waiting)
  await click(snapshot, 'button')
  assert.equal(approvals.length, 3)
  assert.match(approvals[2].description!, /Save/)
  assert(!control('revokeGrant', randomUUID()))
  assert(control('revokeGrant', grant.id))
  assert(!control('revokeGrant', grant.id))
  await read()
  assert.equal(approvals.length, 4)
})

test('pause and an unrelated action each end the grant, a new document requires fresh consent', headless, async t => {
  const { read, click, events, control, approvals, page } = await fixture(t)
  await click(await read())
  assert.equal(approvals.length, 2)
  const first = events.at(-1)?.pagination
  assert(first)
  assert(control('pause'))
  assert(control('resume'))
  assert(!control('revokeGrant', first.id))
  const third = await click(await read())
  assert.equal(approvals.length, 4)
  assert.notEqual(events.at(-1)?.pagination?.id, first.id)
  await click(third, 'button')
  assert.equal(approvals.length, 6)
  assert(!approvals[4].pagination && !approvals[5].pagination)
  assert.equal(page.url(), url(3))
})

test('a redirected page never receives an automatic verification grant', headless, async t => {
  const { read, click, task, approvals, page } = await fixture(t, { redirect: true })
  await click(await read())
  assert.equal(page.url(), origin + '/other')
  assert.equal(approvals.length, 3)
  assert(!approvals[2].pagination)
  assert.equal(task.automaticPages, 0)
})

for (const mode of ['readOnly', 'external'] as const) {
  test(mode + ' does not receive automatic paging or wait authorization', headless, async t => {
    const { read, wait, click, approvals } = await fixture(t, { [mode]: true })
    const before = await read()
    if (mode === 'external') await click(before)
    else await assert.rejects(click(before))
    await wait()
    assert(approvals.every(a => !a.canTrustWait && !a.paginationOffer && !a.pagination))
  })
}

test('manual same-origin navigation invalidates the previous sequence even if it skipped just one link', headless, async t => {
  const { read, click, page, events, approvals, control } = await fixture(t)
  await click(await read())
  const first = events.at(-1)!.pagination!
  assert(first)
  await page.goto(url(3))
  assert(!control('revokeGrant', first.id))
  const next = await read()
  assert.equal(approvals.length, 3)
  assert(!approvals[2].pagination)
  await click(next)
  assert.equal(approvals.length, 4)
  assert.notEqual(events.at(-1)?.pagination?.id, first.id)
})
