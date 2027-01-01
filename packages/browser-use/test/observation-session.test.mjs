import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { BrowserUseSession } from '@solipaw/browser-use'

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE

test('chat queries use only the authorized index and a changed card blocks an otherwise identical click', {
  skip: !executablePath, timeout: 30_000,
}, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  const session = new BrowserUseSession({ extended: true })
  t.after(async () => { await session.close(); await browser.close() })
  const page = await browser.newPage()
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html',
    body: '<article><h2>Amber</h2><button>Choose</button></article>' +
      '<article><h2>Blue</h2><button>Choose</button></article>' +
      '<table><tr><th>Team</th><th>Area</th></tr><tr><td>Orchid</td><td>West</td></tr></table>' +
      '<input type="password" value="private-value"><div contenteditable>private-note</div>' +
      '<output>0</output><script>document.onclick = () => document.querySelector("output").textContent++</script>',
  }))
  await page.goto('https://fixture.invalid/')
  const requests = []
  let replace = false
  const plugin = await session.activate({
    page, context: page.context(),
    async run(action, perform) {
      requests.push([action.name, action.requiresApproval])
      if (replace && action.name === 'browser_click') {
        assert.match(action.description, /Blue/)
        await page.locator('h2').last().evaluate(title => { title.textContent = 'Ruby' })
        replace = false
      }
      return perform()
    },
  })
  const call = async (name, args = {}) => {
    const result = await plugin.tools.find(tool => tool.name === name).execute('test', args)
    return result.content[0].text
  }
  assert.equal(session.available('browser_extract'), false)
  await assert.rejects(call('browser_find', { query: 'Choose' }))
  assert.equal(requests.length, 0)
  const initial = await call('browser_snapshot')
  assert.doesNotMatch(initial, /private-/)
  assert.equal(session.available('browser_extract'), true)
  await page.locator('td').last().evaluate(cell => { cell.textContent = 'Unapproved change' })
  const rows = JSON.parse(await call('browser_extract', { kind: 'rows' }))
  assert.deepEqual(rows.records[1].cells, ['Orchid', 'West'])
  const choices = JSON.parse(await call('browser_find', { query: 'Choose', role: 'button' }))
  assert.deepEqual(choices.records.map(item => item.region), ['Amber', 'Blue'])
  assert.deepEqual(requests, [['browser_snapshot', true], ['browser_extract', false], ['browser_find', false]])
  assert.equal(session.checkpoint.observations, 1)
  assert.equal(session.checkpoint.actions, 0)
  const target = choices.records[1].ref
  replace = true
  await assert.rejects(call('browser_click', { target }), /快照/)
  assert.equal(await page.locator('output').textContent(), '0')
  assert.equal(session.observed, false)
  assert.equal(session.available('browser_find'), false)
  await assert.rejects(call('browser_extract', { kind: 'text' }))
  assert.equal(requests.length, 4)
  const refreshed = await call('browser_snapshot')
  assert.match(refreshed, /Unapproved change/)
  const updated = JSON.parse(await call('browser_find', { query: 'Ruby', role: 'button' }))
  assert.equal(updated.records.length, 1)
  await call('browser_click', { target: updated.records[0].ref })
  assert.equal(await page.locator('output').textContent(), '1')
  assert.deepEqual(requests.slice(-2), [['browser_click', true], ['browser_snapshot', true]])
  session.invalidate()
  assert.equal(session.available('browser_extract'), false)
  await assert.rejects(call('browser_find', { query: 'Choose' }))
})
