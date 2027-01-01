// Run after the Electron compile. Only the app's temporary profile and a loopback fixture are used.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const desktop = fileURLToPath(new URL('../', import.meta.url))
const env = { ...process.env, SOLIPAW_WEB_URL: 'http://127.0.0.1:1' }
delete env.ELECTRON_RENDERER_URL
delete env.ELECTRON_RUN_AS_NODE
delete env.SOLIPAW_BROWSER_EXECUTABLE

test('Electron lists built-in plugins and applies their permissions to Pi without slash commands', { timeout: 90_000 }, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'solipaw-plugins-ui-'))
  const requests = []
  const server = createServer(async (req, res) => {
    if (req.url !== '/v1/chat/completions') return res.writeHead(404).end()
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    requests.push(JSON.parse(Buffer.concat(chunks).toString()))
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const content of ['Plugin reply ' + requests.length, '']) {
      const choices = [{ index: 0, delta: { content }, finish_reason: content ? null : 'stop' }]
      res.write('data: ' + JSON.stringify({ choices }) + '\n\n')
    }
    res.end('data: [DONE]\n\n')
  })
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    await rm(directory, { recursive: true, force: true })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const app = await electron.launch({
    args: ['--headless', '--use-mock-keychain', '--disable-background-networking', '--lang=zh-CN',
      '--user-data-dir=' + directory, desktop],
    env,
  })
  try {
    const isMain = page => page.url().startsWith('solipaw-app://workbench/index.html#')
    const page = app.windows().find(isMain) ?? await app.waitForEvent('window', { predicate: async win => {
      await win.waitForLoadState('domcontentloaded').catch(() => undefined)
      return isMain(win)
    }, timeout: 16000 })
    page.setDefaultTimeout(8500)
    const failures = []
    page.on('pageerror', error => failures.push(error.message))
    page.on('console', message => { if (message.type() === 'error') failures.push(message.text().slice(0, 240)) })
    const button = (name, root = page) => root.getByRole('button', { name, exact: true })
    const item = id => page.getByTestId('plugin-' + id)
    const go = route => page.locator('a[href="#/' + route + '"]').first().click()
    const dialog = page.locator('[data-slot="dialog-content"]')
    const confirm = async () => {
      await page.getByTestId('plugin-confirm').click()
      await dialog.waitFor({ state: 'hidden' })
    }
    const screenshot = async name => {
      const output = process.env.SOLIPAW_PLUGIN_EVIDENCE
      if (!output) return
      await mkdir(output, { recursive: true })
      await page.screenshot({ animations: 'disabled', path: path.join(output, name + '.png') })
    }

    await page.locator('#auth-language [lang="zh-CN"]').click()
    await page.getByTestId('skip-login').click()
    await go('plugins')
    const browser = item('solipaw.browser')
    const data = item('solipaw.data')
    await browser.waitFor()
    await data.getByText('已停用', { exact: true }).waitFor()
    assert.equal(await page.getByRole('article').count(), 3)
    await item('solipaw.file').getByText('已停用', { exact: true }).waitFor()
    assert.equal(await data.getByRole('switch').getAttribute('aria-checked'), 'false')
    assert.equal(await button('导入技能').count(), 0)
    await page.getByText(/助手可按需使用已启用的工具/).waitFor()
    await screenshot('plugin-catalog')
    await button('管理权限', browser).click()
    assert(await page.getByTestId('grant-read').isDisabled())
    for (const id of ['ocr', 'screenshot']) {
      const control = page.getByTestId('grant-' + id)
      assert.equal(await control.getAttribute('aria-checked'), 'false')
      await control.click()
    }
    await page.getByTestId('grant-interact').click()
    await screenshot('plugin-permissions')
    await confirm()
    await button('管理权限', browser).click()
    assert.equal(await page.getByTestId('grant-interact').getAttribute('aria-checked'), 'false')
    for (const id of ['ocr', 'screenshot']) assert.equal(await page.getByTestId('grant-' + id).getAttribute('aria-checked'), 'true')
    await button('取消', dialog).click()
    await browser.getByRole('switch').click()
    await browser.getByText('已停用', { exact: true }).waitFor()
    assert.equal(await browser.getByRole('button', { name: /卸载|安装/ }).count(), 0)
    await page.getByRole('button', { name: /仅看已启用/ }).click()
    await button('清除筛选').waitFor()
    assert.equal(await browser.count(), 0)
    await button('清除筛选').click()
    await browser.getByRole('switch').click()
    await browser.getByText('已启用', { exact: true }).waitFor()
    await button('管理权限', browser).click()
    assert.equal(await page.getByTestId('grant-interact').getAttribute('aria-checked'), 'false')
    for (const id of ['ocr', 'screenshot', 'navigate']) {
      const control = page.getByTestId('grant-' + id)
      assert.equal(await control.getAttribute('aria-checked'), 'true')
      await control.click()
    }
    await confirm()
    const search = page.getByLabel('搜索插件名称、功能或作者')
    await search.fill('/table')
    await button('清除筛选').waitFor()
    assert.equal(await browser.count(), 0)
    await button('清除筛选').click()
    await browser.waitFor()
    await page.getByRole('button', { name: /仅看已启用/ }).click()
    await browser.waitFor()
    assert.equal(await data.count(), 0)
    await page.getByRole('button', { name: /仅看已启用/ }).click()
    await data.getByRole('switch').click()
    await data.getByText('已启用', { exact: true }).waitFor()
    await button('管理权限', data).click()
    assert(await page.getByTestId('grant-read').isDisabled())
    for (const id of ['analyze', 'export'])
      assert.equal(await page.getByTestId('grant-' + id).getAttribute('aria-checked'), 'false')
    await button('取消', dialog).click()
    await dialog.waitFor({ state: 'hidden' })
    await go('plugins/connect')
    await page.getByText('本机临时连接', { exact: true }).waitFor()
    await go('chat')
    await button('配置模型').click()
    await page.getByTestId('add-provider').click()
    await page.locator('#provider-name').fill('Local fixture')
    await page.locator('#provider-base-url').fill('http://127.0.0.1:' + server.address().port + '/v1')
    await page.locator('#provider-model-id').fill('local/fixture')
    await page.getByTestId('save-provider').click()
    await page.getByTestId('edit-provider').waitFor()
    await page.getByTestId('return-to-chat').click()
    await page.getByTestId('data-tools-picker').waitFor()
    const chat = page.getByLabel('消息', { exact: true })
    const messages = ['整理一份库存表', '/summary notes', '/table sample', '/memory example']
    await chat.fill('/')
    assert.equal(await page.getByRole('button', { name: /^\/(summary|table|memory)/ }).count(), 0)
    for (const [index, user] of messages.entries()) {
      await chat.fill(user)
      await button('发送').click()
      await page.getByText('Plugin reply ' + (index + 1), { exact: true }).waitFor()
      await button('重新生成').waitFor()
    }
    assert.deepEqual(requests.map(request => request.messages.at(-1).content), messages)
    const systems = requests.map(request => request.messages.filter(m => m.role === 'system'))
    assert.deepEqual(systems, messages.map(() => systems[0]))
    assert.deepEqual(requests.map(request => request.tools.map(tool => tool.function.name)), messages.map(() => ['browser_snapshot']))

    await go('plugins')
    await browser.getByRole('switch').click()
    await browser.getByText('已停用', { exact: true }).waitFor()
    await go('plugins/connect')
    await page.getByText('请先在 Agent 插件中启用浏览器插件并授予读取权限。', { exact: true }).waitFor()
    await go('chat')
    // Existing datasets from other producers remain selectable without the browser plugin.
    await page.getByTestId('data-tools-picker').click()
    const picker = page.getByTestId('data-tools-dialog')
    await picker.getByText('当前对话暂无可用表格。', { exact: true }).waitFor()
    assert.equal(await picker.getByTestId('data-tools-current').count(), 0)
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'hidden' })
    await chat.fill('继续整理')
    await button('发送').click()
    await page.getByText('Plugin reply 5', { exact: true }).waitFor()
    assert.deepEqual(requests[4].tools ?? [], [])
    await go('plugins')
    await button('账户菜单').click()
    await page.locator('a[href="#/settings/appearance"]').click()
    await page.locator('a[href="#/settings"]').click()
    await page.locator('#interface-language').click()
    await page.getByRole('option', { name: 'English' }).click()
    await page.locator('a[href="#/fingerprints"]').first().click()
    await go('plugins')
    await button('Permissions', browser).waitFor()
    assert.equal(await button('Import skill').count(), 0)
    await browser.getByText('Pi browser assistant', { exact: true }).waitFor()
    await page.getByText('Built-in plugins', { exact: true }).first().waitFor()
    if (process.env.SOLIPAW_PLUGIN_EVIDENCE)
      await page.locator('[data-slot="toast"]').first().waitFor({ state: 'hidden', timeout: 12_000 })
    await screenshot('plugin-catalog-en')
    assert.deepEqual(failures, [])
  } finally {
    await app.close()
  }
})
