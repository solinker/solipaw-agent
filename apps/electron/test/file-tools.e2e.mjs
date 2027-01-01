// Run after the Electron compile. Only the app's temporary profile and a loopback fixture are used.
import ExcelJS from 'exceljs'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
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

test('File Tools imports local CSV, JSON and selected Excel sheets before explicit model authorization', { timeout: 90_000 }, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'solipaw-file-ui-'))
  const requests = []
  const server = createServer(async (req, res) => {
    if (req.url !== '/v1/chat/completions') return res.writeHead(404).end()
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    requests.push(JSON.parse(Buffer.concat(chunks).toString()))
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const last = requests.at(-1).messages.at(-1)
    const action = requests.length === 2 ? ['data_list', {}] : requests.length === 3
      ? ['data_aggregate', { table: JSON.parse(last.content).tables[0].id, column: 1 }] : undefined
    const delta = action ? { tool_calls: [{ index: 0, id: 'fixture' + requests.length, type: 'function',
      function: { name: action[0], arguments: JSON.stringify(action[1]) } }] } : { content: 'Local reply ' + requests.length }
    const choices = [{ index: 0, delta, finish_reason: action ? 'tool_calls' : 'stop' }]
    res.end('data: ' + JSON.stringify({ choices }) + '\n\ndata: [DONE]\n\n')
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
    await page.locator('#auth-language [lang="zh-CN"]').click()
    await page.getByTestId('skip-login').click()
    await go('plugins')
    const files = item('solipaw.file')
    await files.getByText('已停用', { exact: true }).waitFor()
    await files.getByRole('switch').click()
    await files.getByText('已启用', { exact: true }).waitFor()
    const browser = item('solipaw.browser')
    await browser.getByRole('switch').click()
    await browser.getByText('已停用', { exact: true }).waitFor()
    await go('chat')
    const picker = page.getByTestId('file-tools-picker')
    const dialog = page.getByTestId('file-dialog')
    const open = async () => {
      await picker.click()
      await dialog.waitFor()
    }
    const choose = async (name, buffer) => dialog.getByTestId('file-input').setInputFiles({
      name, buffer: Buffer.from(buffer), mimeType: 'application/octet-stream',
    })
    const commit = async text => {
      await dialog.locator('tbody').getByText(text, { exact: true }).waitFor()
      await dialog.getByTestId('file-import').click()
      await dialog.waitFor({ state: 'hidden' })
    }
    await open()
    await choose('broken.csv', 'A,B\n1')
    await dialog.getByRole('alert').waitFor()
    assert(await dialog.getByTestId('file-import').isDisabled())
    await choose('private-list.csv', 'Code,Quantity\r\n001,5\r\n002,8')
    await commit('001')
    await page.waitForURL(/#\/chat\/[\da-f-]+$/)
    const input = page.getByLabel('消息', { exact: true })
    assert.equal(await input.inputValue(), '')
    await open()
    await dialog.getByTestId('file-source-1').waitFor()
    await choose('private-stock.json', '[{"Code":"private-value","Quantity":8}]')
    await commit('private-value')
    const workbook = new ExcelJS.Workbook()
    workbook.addWorksheet('Unused').addRows([['Code'], ['wrong-sheet']])
    workbook.addWorksheet('Selected').addRows([['Code', 'Units'], ['private-xlsx', 10], ['private-extra', 3]])
    await open()
    await choose('private-book.xlsx', await workbook.xlsx.writeBuffer())
    const sheet = dialog.getByTestId('file-sheet')
    await sheet.waitFor()
    assert(await dialog.getByTestId('file-import').isDisabled())
    await sheet.selectOption('1')
    await commit('private-xlsx')
    await open()
    await dialog.getByTestId('file-source-2').click()
    await dialog.getByText('private-value', { exact: true }).waitFor()
    await dialog.getByTestId('file-discard').click()
    await dialog.getByTestId('file-confirm-discard').click()
    await dialog.getByTestId('file-source-3').waitFor()
    assert.equal(await dialog.getByTestId('file-source-2').count(), 0)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(requests.length, 0)
    assert.equal(await page.getByTestId('data-tools-picker').count(), 0)

    const thread = page.url().split('#')[1]
    await go('plugins')
    const data = item('solipaw.data')
    await data.getByRole('switch').click()
    await data.getByText('已启用', { exact: true }).waitFor()
    await button('管理权限', data).click()
    await page.getByTestId('grant-analyze').click()
    await page.getByTestId('plugin-confirm').click()
    await page.getByTestId('plugin-confirm').waitFor({ state: 'hidden' })
    await go('chat')
    await page.locator('a[href="#' + thread + '"]').first().click()
    await button('配置模型').click()
    await page.getByTestId('add-provider').click()
    await page.locator('#provider-name').fill('File fixture')
    await page.locator('#provider-base-url').fill('http://127.0.0.1:' + server.address().port + '/v1')
    await page.locator('#provider-model-id').fill('local/fixture')
    await page.getByTestId('save-provider').click()
    await page.getByTestId('edit-provider').waitFor()
    await page.getByTestId('return-to-chat').click()
    await input.fill('Hello')
    await button('发送').click()
    await page.getByText('Local reply 1', { exact: true }).waitFor()
    assert.deepEqual(requests[0].tools ?? [], [])
    await page.getByTestId('data-tools-picker').click()
    const dataPicker = page.getByTestId('data-tools-dialog')
    await dataPicker.getByTestId('data-tools-source-3').click()
    assert.equal(await dataPicker.getByTestId('data-tools-current').count(), 0)
    await dataPicker.getByTestId('data-tools-apply').click()
    await input.fill('Total units')
    await button('发送').click()
    await page.getByText('Local reply 4', { exact: true }).waitFor()
    assert.deepEqual(requests[1].tools.map(tool => tool.function.name), ['data_list'])
    assert.equal(JSON.parse(requests[2].messages.at(-1).content).tables.length, 1)
    assert.equal(JSON.parse(requests[3].messages.at(-1).content).summary[0].sum, '13')
    assert.doesNotMatch(JSON.stringify(requests), /private-|wrong-sheet|file_import|file_read/)
    await page.getByTestId('data-preview').click()
    await page.getByTestId('data-dialog').locator('tbody').getByText('13', { exact: true }).waitFor()
    assert.deepEqual(failures, [])
  } finally {
    await app.close()
  }
})
