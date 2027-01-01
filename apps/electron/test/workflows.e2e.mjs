// Run after compiling Electron. No official account, production URL, model or user profile is used.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { _electron as electron } from 'playwright-core'

test('a guest edits a scheduled workflow, reviews input requirements and deletes it after restart', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solipaw-workflow-ui-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const desktop = fileURLToPath(new URL('../', import.meta.url))
  const env = { ...process.env, SOLIPAW_WEB_URL: 'http://127.0.0.1:1' }
  delete env.ELECTRON_RENDERER_URL
  delete env.ELECTRON_RUN_AS_NODE
  delete env.SOLIPAW_BROWSER_EXECUTABLE
  async function open(fn) {
    const app = await electron.launch({
      args: ['--headless', '--use-mock-keychain', '--disable-background-networking', '--lang=zh-CN', '--user-data-dir=' + dir, desktop], env,
    })
    try {
      const isMain = page => page.url().startsWith('solipaw-app://workbench/index.html#')
      const page = app.windows().find(isMain) ?? await app.waitForEvent('window', { predicate: async win => {
        await win.waitForLoadState('domcontentloaded').catch(() => undefined)
        return isMain(win)
      }, timeout: 16_000 })
      page.setDefaultTimeout(7000)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      const button = name => page.getByRole('button', { name, exact: true })
      const go = () => page.locator('a[href="#/workflows"]').first().click()
      const capture = async name => {
        if (process.env.SOLIPAW_WORKFLOW_SCREENSHOTS)
          await page.screenshot({ path: join(process.env.SOLIPAW_WORKFLOW_SCREENSHOTS, 'workflow-' + name + '.png') })
      }
      try {
        await fn({ app, page, button, go, capture })
        assert.deepEqual(errors, [])
      } catch (cause) {
        console.error(page.url(), (await page.locator('body').innerText()).slice(-670), errors)
        throw cause
      }
    } finally { await app.close() }
  }
  const title = 'Check inventory'
  await open(async ({ page, button, go, capture }) => {
    await page.locator('#auth-language [lang="zh-CN"]').click()
    await page.getByTestId('skip-login').click()
    await button('新建配置').click()
    await page.locator('#fingerprint-name').fill('Warehouse')
    await button('保存配置').click()
    await page.getByText('Warehouse', { exact: true }).first().waitFor()
    await go()
    await button('新建工作流').click()
    await page.getByLabel('工作流名称').fill(title)
    await page.getByLabel('目标网址').fill('https://example.invalid/orders?private=1')
    await button('保存工作流').click()
    await page.getByRole('alert').filter({ hasText: '查询参数' }).waitFor()
    await page.getByLabel('目标网址').fill('https://example.invalid/orders')
    await button('添加步骤').click()
    await page.getByLabel('动作').nth(1).selectOption('type')
    await page.getByLabel('元素名称').fill('Order number')
    await page.getByLabel('限定网站').fill('https://example.invalid')
    await page.getByLabel('重复周期').selectOption('daily')
    await button('上移').nth(1).click()
    await button('下移').first().click()
    await button('保存工作流').click()
    await page.getByText(title, { exact: true }).waitFor()
    await button('编辑工作流').click()
    assert.equal(await page.getByLabel('元素名称').inputValue(), 'Order number')
    assert.equal(await page.getByLabel('重复周期').inputValue(), 'daily')
    if (process.env.SOLIPAW_WORKFLOW_SCREENSHOTS) await page.getByText('配置已创建。', { exact: true }).waitFor({ state: 'hidden' })
    await capture('editor')
    await button('取消').click()
    await button('运行').click()
    assert.equal(await button('开始回放').isDisabled(), true)
    await page.getByPlaceholder('仅本次填写').fill('one-time-value')
    assert.equal(await button('开始回放').isEnabled(), true)
    await page.getByLabel('起始步骤').selectOption('1')
    assert.equal(await page.getByPlaceholder('仅本次填写').inputValue(), '')
    await capture('review')
    await button('返回工作流').click()
  })
  // Move only this temporary profile's schedule to simulate several days offline.
  const db = new Database(join(dir, 'core', 'browser.db'), { fileMustExist: true })
  try {
    const row = db.prepare("SELECT key, value FROM key_values WHERE key GLOB 'workflow:*'").get()
    assert(!row.value.includes('one-time-value'))
    const item = JSON.parse(row.value)
    item.schedule.nextAt = Date.now() - 3 * 86_400_000 - 60_000
    db.prepare('UPDATE key_values SET value = ? WHERE key = ?').run(JSON.stringify(item), row.key)
  } finally { db.close() }
  await open(async ({ app, page, button, go, capture }) => {
    await go()
    await page.getByText(title, { exact: true }).waitFor()
    await page.getByText(/每天 · /).waitFor()
    await button('运行').waitFor()
    await button('跳过本次').waitFor()
    await capture('list')
    await button('跳过本次').click()
    await button('跳过本次').waitFor({ state: 'hidden' })
    await page.getByText(/每天 · /).waitFor()
    const filename = join(dir, 'temporary-script.json')
    await app.evaluate(({ BrowserWindow }, path) => {
      const workbench = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().startsWith('solipaw-app://workbench/'))
      workbench.webContents.session.once('will-download', (_, item) => item.setSavePath(path))
    }, filename)
    await button('导出脚本').click()
    await button('确认导出').click()
    let script
    for (let i = 0; i < 100 && !script; i++) {
      try { script = JSON.parse(await readFile(filename, 'utf8')) }
      catch { await new Promise(resolve => setTimeout(resolve, 40)) }
    }
    assert.deepEqual(Object.keys(script).sort(), ['format', 'name', 'steps', 'version'])
    assert.equal(script.steps[1].kind, 'type')
    assert(!JSON.stringify(script).includes('one-time-value'))
    await button('删除工作流').click()
    await button('确认删除').click()
    await page.getByText('还没有保存的工作流', { exact: true }).waitFor()
    const file = page.locator('input[type=file][accept*=json]')
    await file.setInputFiles({ name: 'future.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...script, version: 2 })) })
    await page.getByRole('alert').filter({ hasText: 'SoliPaw v1' }).waitFor()
    await file.setInputFiles(filename)
    await page.getByRole('heading', { name: '预览导入' }).waitFor()
    assert.equal(await page.getByLabel('工作流名称').inputValue(), title)
    assert.equal(await page.getByLabel('浏览器配置').inputValue(), '')
    assert.equal(await page.getByLabel('重复周期').inputValue(), '')
    await capture('import')
    await button('保存工作流').click()
    await page.getByRole('alert').filter({ hasText: 'm159' }).waitFor()
    await page.getByLabel('浏览器配置').selectOption({ label: 'Warehouse' })
    await button('保存工作流').click()
    await page.getByText(title, { exact: true }).waitFor()
    assert.equal(await page.getByText(/每天 · /).count(), 0)
  })
})
