// Use an isolated stock Chrome for this adapter suite. The m159 lease suite owns authorized kernel startup.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { createBrowserTools } from '../dist/actions.js'
import { registry } from '../dist/tools/registry.js'
import { renderSnapshot } from '../dist/observation/snapshot.js'

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE

test('only visible snapshot entries produce refs; field contents and embedded frames are omitted', () => {
  const { text, refs } = renderSnapshot([
    { role: 'textbox', ref: 'e1', name: 'Email', text: 'secret1', children: ['secret2'] },
    { role: 'iframe', ref: 'e2', children: [{ role: 'button', name: 'secret3', ref: 'f1e3' }] },
    { role: 'link', name: 'Docs', url: 'https://example.invalid/?secret4' },
    ...Array.from({ length: 40 }, () => 'x'.repeat(1000)),
    { role: 'button', name: 'Not shown', ref: 'e9' },
  ])
  assert.match(text, /textbox "Email" \[ref=e1\]/)
  assert.doesNotMatch(text, /secret|Not shown/)
  assert.deepEqual([...refs], [['e1', 'textbox “Email”']])
  assert(text.length < 25_000)
})

test('Playwright MCP borrows only the selected tab and invalidates targets on handoff', {
  skip: !executablePath, timeout: 40_000,
}, async t => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end(`<title>Local test</title>
      <h1>Fictional order</h1>
      <button onclick="this.textContent='Saved'">Save</button>
      <label>Note <input value="private-note"></label>
      <label>Password <input type="password" value="private-password"></label>
      <select aria-label="Color"><option>Red</option><option value="private-option">Blue</option></select>
      <a href="/?tracking=private-link">View</a>
      <input type="password" role="option" value="private-aria">
      <div contenteditable="true">private-editor</div>
      <iframe srcdoc="<button>Other frame</button>"></iframe>
      <div style="height:3000px"></div>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const origin = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const context = await browser.newContext()
  const other = await context.newPage()
  await other.setContent('<title>Other tab</title><button>Not authorized</button>')
  const page = await context.newPage()
  const actions = []
  let approve = true
  let beforeAction
  const host = {
    context, page,
    async run(action, perform) {
      actions.push(action)
      if (action.requiresApproval && !approve) throw new Error('Declined')
      await beforeAction?.()
      return perform()
    },
  }
  const definitions = await registry()
  const foreign = await browser.newContext()
  assert.throws(() => createBrowserTools({ ...host, context: foreign }, definitions), /当前会话/)
  const plugin = createBrowserTools(host, definitions)
  t.after(() => plugin.close())
  const tools = new Map(plugin.tools.map(tool => [tool.name, tool]))
  assert.deepEqual([...tools.keys()].sort(), [
    'browser_click', 'browser_hover', 'browser_navigate', 'browser_scroll', 'browser_select_option', 'browser_snapshot', 'browser_type', 'browser_wait_for',
  ])
  const call = async (name, input = {}, signal) => (await tools.get(name).execute('test', input, signal)).content[0].text
  const observe = async () => {
    const text = await call('browser_snapshot')
    assert.match(text, /Fictional order/)
    assert.doesNotMatch(text, /Other tab|Not authorized|private-|Other frame|Entered note/)
    assert.equal(actions.at(-1).requiresApproval, true)
    return text
  }
  const ref = (text, label) => {
    const line = text.split('\n').find(l => l.includes('[ref=') && l.includes('"' + label + '"'))
    const id = line?.match(/\[ref=((?:f\d+)?e\d+)\]/)?.[1]
    assert.ok(id, label + ' should have a ref')
    return id
  }
  for (const url of ['file:///tmp', 'chrome://settings', 'javascript:0', 'data:text/plain,x', 'https://a:b@example.invalid'])
    await assert.rejects(call('browser_navigate', { url }), /HTTPS/)
  await assert.rejects(call('browser_snapshot'), /HTTPS/)
  await assert.rejects(call('browser_snapshot', { filename: 'forbidden' }), /参数/)
  await assert.rejects(call('browser_click', { target: 'button' }), /参数/)
  await assert.rejects(call('browser_type', { target: 'e1', text: 'secret', submit: true }), /参数/)
  assert.equal(actions.length, 0)
  await call('browser_navigate', { url: origin + '/?tracking=private-url' })
  assert.equal(actions[0].description, '打开 ' + origin)
  const initial = await observe()
  const save = { target: ref(initial, 'Save') }
  await assert.rejects(call('browser_click', { target: 'e987654' }), /快照/)
  await assert.rejects(call('browser_type', { target: ref(initial, 'Password'), text: 'blocked' }), /手动操作/)
  assert.equal(await page.getByLabel('Password').inputValue(), 'private-password')
  approve = false
  await assert.rejects(call('browser_snapshot'), /Declined/)
  await assert.rejects(call('browser_click', save), /Declined/)
  assert.equal(await page.getByRole('button').textContent(), 'Save')
  assert.match(actions.at(-1).description, /button.*Save/)
  approve = true
  beforeAction = () => page.getByRole('button').evaluate(el => { el.textContent = 'Changed' })
  await assert.rejects(call('browser_click', save), /快照/)
  await page.getByRole('button').evaluate(el => { el.textContent = 'Save' })
  beforeAction = undefined
  const beforeTakeover = { target: ref(await observe(), 'Save') }
  beforeAction = () => plugin.invalidate()
  await assert.rejects(call('browser_click', beforeTakeover), /快照/)
  beforeAction = undefined
  await assert.rejects(call('browser_click', beforeTakeover), /快照/)
  const text = await observe()
  await call('browser_type', { target: ref(text, 'Note'), text: 'Entered note' })
  await assert.rejects(call('browser_click', save), /快照/)
  assert.equal(await page.getByLabel('Note').inputValue(), 'Entered note')
  const select = await observe()
  assert.match(select, /option "Blue"/)
  await call('browser_select_option', { target: ref(select, 'Color'), values: ['Blue'] })
  assert.equal(await page.getByLabel('Color').inputValue(), 'private-option')
  await page.getByRole('button').evaluate(el => {
    el.onmouseenter = () => setTimeout(() => el.insertAdjacentHTML('afterend', '<p>Menu ready</p>'), 120)
  })
  await call('browser_hover', { target: ref(await observe(), 'Save') })
  await call('browser_wait_for', { text: 'Menu ready', timeoutMs: 2000 })
  assert.match(await observe(), /Menu ready/)
  await assert.rejects(call('browser_wait_for', { text: 'never', timeoutMs: 10001 }), /参数/)
  await assert.rejects(call('browser_wait_for', { text: 'Other tab', timeoutMs: 160 }), /未完成/)
  await call('browser_click', { target: ref(await observe(), 'Save') })
  assert.match(await observe(), /button "Saved"/)
  await call('browser_scroll', { direction: 'down' })
  await page.waitForFunction(() => window.scrollY > 0, null, { timeout: 2000 })
  assert.doesNotMatch(JSON.stringify(actions), /private-|Entered note/)
  assert(actions.filter(x => x.name !== 'browser_snapshot').every(x => x.requiresApproval))
  await other.bringToFront()
  const third = await context.newPage()
  await third.setContent('<button>Other tab</button>')
  const thirdOpen = await observe()
  beforeAction = () => page.reload()
  await assert.rejects(call('browser_click', { target: ref(thirdOpen, 'Saved') }), /快照/)
  beforeAction = undefined
  const afterReload = await observe()
  await call('browser_type', { target: ref(afterReload, 'Note'), text: 'After reload' })
  assert.equal(await page.getByLabel('Note').inputValue(), 'After reload')
  await assert.rejects(call('browser_snapshot', {}, globalThis.AbortSignal.abort()), { name: 'AbortError' })
  await plugin.close()
  await assert.rejects(call('browser_snapshot'), /已关闭/)
  assert.equal(context.pages().length, 3)
  assert.equal(await other.getByRole('button').textContent(), 'Not authorized')
  assert.equal(await page.getByRole('button').textContent(), 'Save')
  assert.equal(browser.isConnected(), true)
})
