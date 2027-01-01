import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import { _electron as electron } from 'playwright-core'

test('Electron renders a streamed ordinary chat reply and saves only the selected table as plain XLSX text', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'solipaw-xlsx-'))
  const desktop = fileURLToPath(new URL('../', import.meta.url))
  const env = { ...process.env, SOLIPAW_WEB_URL: 'http://127.0.0.1:1' }
  delete env.ELECTRON_RENDERER_URL
  delete env.ELECTRON_RUN_AS_NODE
  delete env.SOLIPAW_BROWSER_EXECUTABLE
  const requests = []
  const server = createServer(async (request, response) => {
    if (request.url !== '/v1/chat/completions') return response.writeHead(404).end()
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    requests.push(JSON.parse(Buffer.concat(chunks).toString()))
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const content of [
      '库存清单\n\n| 编号 | 商品 | 备注 |\n| --- | --- | --- |\n',
      '| 00042 | **笔记本** | =2+2 |\n| 00059 | [文件夹](https://example.invalid/private) | 待核对 |',
      '\n\n| 汇总 | 数量 |\n| --- | --- |\n| 记录 | 2 |', '',
    ]) {
      const choices = [{ index: 0, delta: { content }, finish_reason: content ? null : 'stop' }]
      response.write('data: ' + JSON.stringify({ choices }) + '\n\n')
    }
    response.end('data: [DONE]\n\n')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  const app = await electron.launch({
    args: ['--headless', '--use-mock-keychain', '--disable-background-networking', '--lang=zh-CN', '--user-data-dir=' + dir, desktop], env,
  })
  try {
    const isMain = page => page.url().startsWith('solipaw-app://workbench/index.html#')
    const page = app.windows().find(isMain) ?? await app.waitForEvent('window', { predicate: async win => {
      await win.waitForLoadState('domcontentloaded').catch(() => undefined)
      return isMain(win)
    }, timeout: 16_000 })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(8500)
    const button = (name, root = page) => root.getByRole('button', { name, exact: true })
    const go = route => page.locator('a[href="#/' + route + '"]').first().click()
    await page.locator('#auth-language [lang="zh-CN"]').click()
    await page.getByTestId('skip-login').click()
    await go('chat')
    await button('配置模型').click()
    await page.getByTestId('add-provider').click()
    await page.locator('#provider-name').fill('Local fixture')
    await page.locator('#provider-base-url').fill('http://127.0.0.1:' + server.address().port + '/v1')
    await page.locator('#provider-model-id').fill('local/fixture')
    await page.getByTestId('save-provider').click()
    await page.getByTestId('edit-provider').waitFor()
    await page.getByTestId('return-to-chat').click()
    const input = page.getByLabel('消息', { exact: true })
    await input.fill('将库存清单整理成表格，并单独汇总数量。')
    await button('发送').click()
    await button('重新生成').waitFor()
    const actions = button('导出 Excel')
    await actions.nth(1).waitFor()
    assert.equal(await actions.count(), 2)
    assert.equal(requests[0].messages.at(-1).content, '将库存清单整理成表格，并单独汇总数量。')
    const filename = join(dir, 'export.xlsx')
    await app.evaluate(({ BrowserWindow }, path) => {
      const workbench = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().startsWith('solipaw-app://workbench/'))
      workbench.webContents.session.once('will-download', (_, item) => item.setSavePath(path))
    }, filename)
    await actions.first().click()
    const book = new ExcelJS.Workbook()
    for (let i = 0; i < 125; i++) {
      try { await book.xlsx.readFile(filename); break }
      catch { await new Promise(resolve => setTimeout(resolve, 40)) }
    }
    assert.equal(book.worksheets.length, 1, await page.locator('body').innerText())
    const sheet = book.getWorksheet('Table')
    assert.equal(sheet.rowCount, 3)
    assert.equal(sheet.columnCount, 3)
    assert.deepEqual(sheet.getRow(2).values.slice(1), ['00042', '笔记本', '=2+2'])
    assert.deepEqual(sheet.getRow(3).values.slice(1), ['00059', '文件夹', '待核对'])
    assert(!sheet.getCell('C2').formula && !sheet.getCell('B3').hyperlink)
    assert.equal(requests.length, 1)
    if (process.env.SOLIPAW_TABLE_EVIDENCE) {
      await page.locator('[data-slot="toast"]').first().waitFor({ state: 'hidden', timeout: 12_000 })
      await page.screenshot({ animations: 'disabled', path: join(process.env.SOLIPAW_TABLE_EVIDENCE, 'table-export.png') })
    }
    assert.deepEqual(errors, [])
  } finally { await app.close() }
})
