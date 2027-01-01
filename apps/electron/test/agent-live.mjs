// Called only by the temporary PostgreSQL + m159 lease suite. Uses a fresh desktop profile.
// The clipboard is replaced in the test renderer, so a short-lived token never enters the system clipboard.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { createSession } from '../../../packages/mcp-server/src/session.js'

export async function verifyDesktopAgent({ binary, origin, events }) {
  assert(binary.includes('FingerprintDev/'))
  const dir = await mkdtemp(join(tmpdir(), 'solipaw-agent-ui-'))
  const executable = join(dir, 'headless')
  const desktop = fileURLToPath(new URL('../', import.meta.url))
  const profile = 'Warehouse'
  const requests = []
  let failure
  let app
  let win
  const model = createServer(async (req, res) => {
    if (req.url !== '/v1/chat/completions') return res.writeHead(404).end()
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      const names = body.tools.map(tool => tool.function.name).sort()
      const last = body.messages.at(-1)
      const number = requests.push(names)
      const send = (delta, finish_reason) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const chunk = d => 'data: ' + JSON.stringify({ choices: [{ index: 0, ...d }] }) + '\n\n'
        res.end(chunk({ delta: { role: 'assistant', ...delta }, finish_reason: null }) +
          chunk({ delta: {}, finish_reason }) + 'data: [DONE]\n\n')
      }
      const tool = (name, args = {}) => send({ tool_calls: [{ index: 0, id: 'turn' + number, type: 'function',
        function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls')
      if (number === 1) return tool('browser_snapshot')
      if (number === 2) {
        const target = last.content.match(/button "Test" \[ref=(e\d+)\]/)?.[1]
        assert(target)
        return tool('browser_click', { target })
      }
      if (number === 3) {
        assert.match(last.content, /button "42"/)
        return send({ content: 'Button now shows 42.' }, 'stop')
      }
      if (number === 4) return tool('browser_snapshot')
      if (number === 5) {
        assert.deepEqual(names, ['browser_snapshot'])
        return tool('browser_snapshot')
      }
      assert.equal(number, 6)
      assert.deepEqual(names, ['browser_snapshot', 'browser_wait_for'])
      assert.match(last.content, /button "42"/)
      return send({ content: 'Verified 42 without repeating any action.' }, 'stop')
    } catch (error) { failure = error; res.writeHead(500).end() }
  })
  const evidence = process.env.SOLIPAW_AGENT_EVIDENCE
  const screenshot = async name => {
    if (evidence) await win.screenshot({ path: join(evidence, name + '.png') })
  }
  try {
    await new Promise(resolve => model.listen(0, '127.0.0.1', resolve))
    assert(!binary.includes("'"))
    await writeFile(executable, '#!/bin/sh\nexec \'' + binary + '\' "$@" --headless --use-mock-keychain\n', { mode: 0o700 })
    app = await electron.launch({
      args: ['--headless', '--use-mock-keychain', '--disable-background-networking', '--lang=zh-CN', '--user-data-dir=' + dir, desktop],
      env: { HOME: dir, PATH: process.env.PATH, TMPDIR: dir, SOLIPAW_WEB_URL: origin, SOLIPAW_BROWSER_EXECUTABLE: executable },
    })
    const main = page => page.url().startsWith('solipaw-app://workbench/index.html#')
    win = app.windows().find(main) ?? await app.waitForEvent('window', { predicate: async page => {
      await page.waitForLoadState('domcontentloaded').catch(() => {})
      return main(page)
    } })
    win.setDefaultTimeout(10_000)
    const button = name => win.getByRole('button', { name, exact: true })
    const go = path => win.locator('a[href="#/' + path + '"]').first().click()
    const choose = async () => {
      await win.getByLabel('选择浏览器配置', { exact: true }).click()
      await win.getByRole('option', { name: profile }).click()
    }
    await win.getByTestId('skip-login').waitFor()
    await win.locator('#auth-language [lang="zh-CN"]').click()
    await win.getByTestId('skip-login').click()
    await button('新建配置').click()
    await win.locator('#fingerprint-name').fill(profile)
    await button('保存配置').click()
    await win.getByText(profile, { exact: true }).first().waitFor()
    await go('plugins')
    await go('plugins/connect')
    await choose()
    await button('启动连接').click()
    await win.getByTestId('copy-session').waitFor({ timeout: 18_000 })
    await screenshot('connect')
    const pairing = Promise.withResolvers()
    await win.exposeFunction('captureFixtureToken', token => pairing.resolve(token))
    await win.evaluate(() => Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: token => window.captureFixtureToken(token) }, configurable: true,
    }) && true)
    await win.getByTestId('copy-session').click()
    await button('已复制').waitFor()
    const session = createSession(await pairing.promise)
    const approval = win.getByTestId('browser-agent-approve')
    const opening = session.call('browser_navigate', { url: origin + '/probe' })
    void opening.catch(() => {})
    await approval.waitFor()
    await screenshot('external-approval')
    await approval.click()
    await win.getByText('读取当前页面', { exact: true }).waitFor()
    await approval.click()
    assert.match(await opening, /button "Test"/)
    await go('chat')
    await button('配置模型').click()
    await assert.rejects(session.call('browser_snapshot', {}))
    session.close()
    await win.getByTestId('add-provider').click()
    await win.locator('#provider-name').fill('Local fixture')
    await win.locator('#provider-base-url').fill('http://127.0.0.1:' + model.address().port + '/v1')
    await win.locator('#provider-model-id').fill('local/test')
    await win.getByTestId('save-provider').click()
    await win.getByTestId('edit-provider').waitFor()
    await win.getByTestId('return-to-chat').click()
    await choose()
    const send = async text => {
      await win.getByLabel('消息', { exact: true }).fill(text)
      await button('发送').click()
      await approval.waitFor()
    }
    await send('点击 Test 并核对变化。')
    await screenshot('approve-reads')
    await win.getByTestId('browser-agent-reads').click()
    await win.getByText(/点击元素 .*Test/).waitFor()
    await approval.click()
    await win.getByText('Button now shows 42.', { exact: true }).waitFor()
    await win.getByRole('link', { name: '保存为工作流' }).waitFor()
    await screenshot('workflow-chat')
    await send('检查任务状态')
    await win.getByTestId('browser-agent-reject').click()
    await win.getByTestId('recover-browser').waitFor()
    await screenshot('recover')
    await win.getByTestId('recover-browser').click()
    await approval.click()
    await win.getByText('Verified 42 without repeating any action.', { exact: true }).waitFor()
    await win.getByRole('link', { name: '保存为工作流' }).click()
    await button('保存工作流').waitFor()
    await screenshot('recorded-step')
    await go('fingerprints')
    await button('停止 Warehouse 的浏览器').click()
    await win.getByRole('button', { name: '启动 Warehouse 的浏览器', disabled: false }).waitFor()
    assert.equal(events.filter(([action]) => action === 'acquire').length, 1)
    assert.equal(events.filter(([action]) => action === 'release').length, 1)
    assert.equal(requests.length, 6)
  } catch (error) {
    if (win) console.error('Agent UI fixture', new URL(win.url()).hash.split('?')[0], requests)
    throw failure ?? error
  } finally {
    model.closeAllConnections()
    model.close()
    if (app) {
      await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }) }).catch(() => {})
      await app.close()
    }
    await rm(dir, { recursive: true, force: true })
  }
}
