// Run after compiling Desktop. Uses a temporary Electron profile and an unreachable cloud URL.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import ExcelJS from 'exceljs'
import { chromium, _electron as electron } from 'playwright-core'

const desktop = fileURLToPath(new URL('../', import.meta.url))
const env = { ...process.env, SOLIPAW_WEB_URL: 'http://127.0.0.1:1' }
delete env.ELECTRON_RENDERER_URL
delete env.ELECTRON_RUN_AS_NODE
delete env.SOLIPAW_BROWSER_EXECUTABLE

async function open(dir, run) {
  const errors = []
  const app = await electron.launch({
    args: ['--headless', '--use-mock-keychain', '--disable-background-networking', '--lang=zh-CN', '--user-data-dir=' + dir, desktop],
    env,
  })
  try {
    const isMain = page => page.url().startsWith('solipaw-app://workbench/index.html#')
    const page = app.windows().find(isMain) ?? await app.waitForEvent('window', { predicate: async win => {
      await win.waitForLoadState('domcontentloaded').catch(() => undefined)
      return isMain(win)
    }, timeout: 16000 })
    page.setDefaultTimeout(7000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 240)) })
    const button = name => page.getByRole('button', { name, exact: true })
    const go = route => page.locator('a[href="#/' + route + '"]').first().click()
    try {
      await run({ app, page, button, go })
    } catch (error) {
      console.error(page.url(), (await page.locator('body').innerText()).slice(-670), errors)
      throw error
    }
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
  }
}

test('Electron guest workspace is local and survives restart', { timeout: 90000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'solipaw-local-ui-'))
  try {
    await open(dir, async ({ app, page, button, go }) => {
      await page.getByTestId('skip-login').waitFor()
      await page.locator('#auth-language [lang="zh-CN"]').click()
      await page.locator('a[href="#/register"]').click()
      await page.getByPlaceholder('you@gmail.com').waitFor()
      await page.locator('a[href="#/login"]').click()
      await page.getByPlaceholder('you@example.com').waitFor()
      for (const provider of ['Google', 'GitHub']) {
        await button('使用 ' + provider + ' 继续').click()
        await page.getByRole('alertdialog').waitFor()
        await page.keyboard.press('Escape')
        await page.getByRole('alertdialog').waitFor({ state: 'hidden' })
      }
      await page.getByTestId('skip-login').click()
      await button('新建配置').waitFor()
      await go('proxies')
      await button('添加代理').click()
      await page.getByPlaceholder('主机地址').fill('127.0.0.1')
      await page.getByLabel('端口', { exact: true }).fill('8191')
      await page.getByPlaceholder('默认用地址').fill('Local proxy')
      await button('保存').click()
      await page.getByText('Local proxy', { exact: true }).first().waitFor()

      const fixture = path.join(dir, 'example-extension')
      await mkdir(fixture)
      await writeFile(path.join(fixture, 'manifest.json'), JSON.stringify({ manifest_version: 3, version: '1.0', name: 'Local extension' }))
      await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
      }, fixture)
      await go('extensions')
      await button('添加扩展').click()
      await button('选择文件夹').click()
      await page.getByText('Local extension', { exact: true }).first().waitFor()
      await page.getByText('已在本机保存 1 个扩展', { exact: true }).first().waitFor()
      await go('fingerprints')
      await button('新建配置').click()
      await page.locator('#fingerprint-name').fill('Local profile')
      await page.getByText(/当前使用离线模板/).first().waitFor()
      await button('保存配置').click()
      await page.getByText('Local profile', { exact: true }).first().waitFor()

      await go('chat')
      await button('新建分组').click()
      await page.getByLabel('分组名称').fill('Local project')
      await button('创建').click()
      await page.getByRole('link', { name: '在“Local project”中新建对话' }).click()
      await page.getByLabel('对话分组', { exact: true }).getByText('Local project').waitFor()
      await page.getByLabel('选择浏览器配置', { exact: true }).click()
      await page.getByRole('option', { name: 'Local profile' }).click()
      await button('选择浏览器').click()
      const localBrowser = page.getByRole('menuitem', { name: /Google Chrome|Microsoft Edge|Chromium/ }).first()
      if (await localBrowser.count()) {
        await localBrowser.click()
        await button('选择浏览器').click()
        await page.getByRole('menuitem', { name: '默认浏览器' }).click()
      } else await page.keyboard.press('Escape')
      await page.getByLabel('选择浏览器配置', { exact: true }).getByText('Local profile').waitFor()
      await page.getByLabel('消息', { exact: true }).fill('Saved locally')
      await button('保存对话草稿').click()
      await page.waitForURL(/#\/chat\/[a-z0-9-]+/)
      await button('账户菜单').click()
      await page.locator('a[href="#/settings/appearance"]').click()
      await page.getByRole('heading', { name: '外观', exact: true }).first().waitFor()
    })
    await open(dir, async ({ page, go }) => {
      await page.getByText('Local profile', { exact: true }).first().waitFor()
      await go('extensions')
      await page.getByText('Local extension', { exact: true }).first().waitFor()
      await go('proxies')
      await page.getByText('Local proxy', { exact: true }).first().waitFor()
      await go('chat')
      await page.getByText('Local project', { exact: true }).first().waitFor()
      await page.getByRole('link', { name: 'Saved locally', exact: true }).click()
      await page.getByRole('heading', { name: 'Saved locally' }).waitFor()
      await page.getByLabel('选择浏览器配置', { exact: true }).getByText('Local profile').waitFor()
      assert.equal(await page.getByLabel('消息', { exact: true }).inputValue(), 'Saved locally')
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('proxy setup preserves the open fingerprint draft and applies the new proxy', { timeout: 50000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'solipaw-proxy-ui-'))
  try {
    await open(dir, async ({ page, button }) => {
      await page.locator('#auth-language [lang="zh-CN"]').click()
      await page.getByTestId('skip-login').click()
      await button('新建配置').click()
      await page.locator('#fingerprint-name').fill('Keep draft')
      await button('网络设置').click()
      await page.getByLabel('代理来源', { exact: true }).getByText('代理配置', { exact: true }).click()
      await button('添加代理').click()
      await page.getByPlaceholder('主机地址').fill('127.0.0.1')
      await page.getByLabel('端口', { exact: true }).fill('8592')
      await page.getByPlaceholder('默认用地址').fill('New proxy')
      await button('保存').click()
      await page.locator('#fp-pool-proxy').getByText('New proxy').waitFor()
      assert.equal(await page.locator('#fingerprint-name').inputValue(), 'Keep draft')
      await button('保存配置').click()
      await page.getByText('Keep draft', { exact: true }).first().waitFor()
    })
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('custom AI service, streamed replies, cancellation, retry and continuation after restart', { timeout: 90000 }, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'solipaw-model-ui-'))
  const secret = 'test-' + randomUUID()
  const turns = []
  let tested = 0
  let listed = 0
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== 'Bearer ' + secret) {
      response.writeHead(401).end()
      return
    }
    if (request.url === '/v1/models' && request.method === 'GET') {
      listed++
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ data: [{ id: 'example/alpha' }, { id: 'example/beta' }] }))
      return
    }
    if (request.url !== '/v1/chat/completions' || request.method !== 'POST') {
      response.writeHead(404).end()
      return
    }
    const data = []
    for await (const chunk of request) data.push(chunk)
    const body = JSON.parse(Buffer.concat(data).toString())
    if (!body.stream) {
      tested++
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }] }))
      return
    }
    turns.push(body)
    if (turns.length === 4) {
      response.writeHead(401, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'Private diagnostic ' + secret } }))
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
    const send = (content, finish_reason = null) => {
      const chunk = { choices: [{ index: 0, delta: { content }, finish_reason }] }
      response.write('data: ' + JSON.stringify(chunk) + '\n\n')
    }
    if (turns.length === 2 || turns.length === 7) {
      send('Partial reply')
      return // Wait until the Stop button cancels the network request.
    }
    send('**Answer ' + turns.length + '**')
    send(' from ' + body.model, 'stop')
    response.end('data: [DONE]\n\n')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  })
  const baseURL = 'http://127.0.0.1:' + server.address().port + '/v1'
  const prompt = 'First message'
  const system = 'Answer concisely'
  await open(dir, async ({ page, go, button }) => {
    await page.locator('#auth-language [lang="zh-CN"]').click()
    await page.getByTestId('skip-login').click()
    await go('chat')
    const input = page.getByLabel('消息', { exact: true })
    await input.fill(prompt)
    await button('配置模型').click()
    await page.getByTestId('add-provider').click()
    await page.locator('#provider-name').fill('Local test')
    await page.locator('#provider-base-url').fill(baseURL)
    await page.locator('#provider-api-key').fill('incorrect')
    await page.getByTestId('discover-models').click()
    await page.getByRole('alert').filter({ hasText: /认证失败/ }).waitFor()
    await page.locator('#provider-api-key').fill(secret)
    await page.getByTestId('discover-models').click()
    await button('example/alpha').click()
    await page.getByLabel('搜索模型', { exact: true }).fill('BETA')
    assert.equal(await button('example/alpha').count(), 0)
    await button('example/beta').click()
    await page.getByLabel('搜索模型', { exact: true }).fill('')
    assert.equal(await button('example/alpha').getAttribute('aria-pressed'), 'true')
    await page.getByTestId('provider-advanced').click()
    await page.locator('#provider-system-prompt').fill(system)
    await page.getByTestId('test-model').click()
    await page.getByText('连接成功', { exact: true }).waitFor()
    await page.getByTestId('save-provider').click()
    await page.getByTestId('edit-provider').click()
    assert.equal(await page.locator('#provider-api-key').inputValue(), '')
    await page.locator('#provider-base-url').fill(baseURL + '/other')
    assert.equal(await page.getByTestId('test-model').isDisabled(), true)
    await button('取消').click()
    await page.getByTestId('return-to-chat').click()
    assert.equal(await input.inputValue(), prompt)
    await button('发送').click()
    await page.getByTestId('assistant-message').locator('strong').filter({ hasText: 'Answer 1' }).waitFor()
    await button('重新生成').waitFor()
    assert.equal(listed, 1)
    assert.equal(tested, 1)
    assert.equal(turns[0].model, 'example/alpha')
    const entry = turns[0].messages[0].content
    assert(entry.startsWith(system + '\n\nAnswer directly'))
    assert.doesNotMatch(entry, /The host owns the browser/)
    assert.deepEqual(turns[0].messages, [{ role: 'system', content: entry }, { role: 'user', content: prompt }])
    await page.getByLabel('选择模型', { exact: true }).click()
    await page.getByRole('option', { name: 'example/beta' }).click()
    await input.fill('Second message')
    await input.press('Enter')
    await page.getByText('Partial reply', { exact: true }).waitFor()
    await button('停止生成').click()
    await page.getByText('已停止生成', { exact: true }).waitFor()
    await button('重试').click()
    await page.getByText('Answer 3', { exact: true }).waitFor()
    await button('重新生成').waitFor()
    assert.equal(turns[2].model, 'example/beta')
    assert.equal(turns[1].messages[0].content, entry)
    assert.deepEqual(turns[2].messages, [{ role: 'system', content: system }, ...turns[1].messages.slice(1)])
    assert.deepEqual(turns[2].tools ?? [], [])
    assert.equal(await page.getByTestId('user-message').count(), 2)
    assert.equal(await page.getByTestId('assistant-message').count(), 2)
  })
  await open(dir, async ({ page, go, button }) => {
    await go('chat')
    await page.getByRole('link', { name: prompt, exact: true }).click()
    await page.getByText('Answer 3', { exact: true }).waitFor()
    await page.getByLabel('选择模型', { exact: true }).getByText('example/beta').waitFor()
    await page.getByLabel('消息', { exact: true }).fill('Third message')
    await button('发送').click()
    await page.getByTestId('assistant-message').getByRole('alert').waitFor()
    assert(!(await page.locator('body').innerText()).includes(secret))
    await button('重试').click()
    await page.getByText('Answer 5', { exact: true }).waitFor()
    assert.equal(turns[4].messages[4].content, '**Answer 3** from example/beta')
    assert.equal(turns[4].messages.at(-1).content, 'Third message')
    await button('重新生成').click()
    await page.getByText('Answer 6', { exact: true }).waitFor()
    assert.deepEqual(turns[4].messages, turns[5].messages)
    assert.equal(await page.getByTestId('assistant-message').count(), 3)
    assert.equal(turns.length, 6)
    await page.getByLabel('消息', { exact: true }).fill('Pause this one')
    await button('发送').click()
    await page.getByText('Partial reply', { exact: true }).waitFor()
    await go('proxies')
    await go('chat')
    await page.getByRole('link', { name: prompt, exact: true }).click()
    await button('停止生成').waitFor()
    await button('账户菜单').click()
    await page.locator('a[href="#/settings/appearance"]').click()
    await page.locator('a[href="#/settings/models"]').click()
    await page.getByTestId('delete-provider').click()
    await page.getByTestId('confirm-delete-provider').click()
    await page.getByTestId('add-provider').waitFor()
    await page.locator('a[href="#/fingerprints"]').first().click()
    await go('chat')
    await page.getByRole('link', { name: prompt, exact: true }).click()
    await page.getByText('已停止生成', { exact: true }).waitFor()
    await page.getByText('原模型不可用，请重新选择模型。').waitFor()
    assert.equal(turns.length, 7)
  })
})

test('model directory filters, saves presets without contacting vendors and preserves explicit defaults', { timeout: 60000 }, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'solipaw-preset-ui-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await open(dir, async ({ page, go, button }) => {
    await page.locator('#auth-language [lang="zh-CN"]').click()
    await page.getByTestId('skip-login').click()
    await go('chat')
    await button('配置模型').click()
    await page.locator('#settings-search').fill('月之暗面')
    await page.locator('a[href="#/settings/models"]').waitFor()
    assert.equal(await page.locator('a[href="#/settings/appearance"]').count(), 0)
    await page.locator('#settings-search').fill('')
    const search = page.getByLabel('搜索服务商或模型')
    await search.fill('claude')
    await page.getByTestId('preset-anthropic').waitFor()
    assert.equal(await page.getByTestId('preset-ollama').count(), 0)
    await button('本地部署').click()
    await button('清除筛选').click()
    await button('模型厂商').click()
    await search.fill('深度求索')
    await page.getByTestId('preset-deepseek').click()
    const key = page.locator('#provider-api-key')
    const save = page.getByTestId('save-provider')
    const advance = page.getByTestId('provider-advanced')
    const secret = 'fixture-' + randomUUID()
    assert.equal(await key.getAttribute('type'), 'password')
    assert.equal(await save.isDisabled(), true)
    assert.equal(await page.getByRole('link', { name: '获取 API Key' }).getAttribute('href'), 'https://platform.deepseek.com/api_keys')
    assert.equal(await button('deepseek-flash').getAttribute('aria-pressed'), 'true')
    await key.fill(secret)
    await button('显示密钥').click()
    assert.equal(await key.inputValue(), secret)
    assert.equal(await key.getAttribute('type'), 'text')
    await button('隐藏密钥').click()
    await button('deepseek-v4-pro').click()
    await button('将 deepseek-v4-pro 设为默认模型').click()
    await save.click()
    const defaultModel = page.locator('#default-model')
    await defaultModel.getByText('DeepSeek · deepseek-v4-pro').waitFor()
    await page.getByTestId('edit-provider').click()
    assert.equal(await key.inputValue(), '')
    await advance.click()
    assert.equal(await page.locator('#provider-base-url').inputValue(), 'https://api.deepseek.com')
    await page.locator('#provider-base-url').fill('https://example.invalid/v1')
    assert.equal(await page.getByRole('link', { name: '获取 API Key' }).count(), 0)
    assert.equal(await save.isDisabled(), true)
    assert.equal(await page.getByTestId('discover-models').isDisabled(), true)
    await page.getByTestId('clear-provider-key').click()
    assert.equal(await save.isEnabled(), true)
    await button('取消').click()
    await search.fill('')
    await button('本地部署').click()
    await page.getByTestId('preset-ollama').click()
    await page.getByText('http://127.0.0.1:11434/v1', { exact: true }).waitFor()
    assert.equal(await page.getByTestId('discover-models').isEnabled(), true)
    assert.equal(await save.isDisabled(), true)
    const manual = page.locator('#provider-model-id')
    await manual.fill('example:local')
    await manual.press('Enter')
    assert.equal(await button('example:local').getAttribute('aria-pressed'), 'true')
    await save.click()
    await page.getByRole('heading', { name: 'Ollama' }).waitFor()
    assert.equal(await defaultModel.innerText(), 'DeepSeek · deepseek-v4-pro')
    await defaultModel.click()
    await page.getByRole('option', { name: 'Ollama · example:local' }).click()
    await defaultModel.getByText('Ollama · example:local').waitFor()
    await page.getByTestId('return-to-chat').click()
    await page.getByLabel('选择模型', { exact: true }).getByText('example:local').waitFor()
  })
})

test('native presets, local Gemini stream, capability hints and OpenRouter authorization cancellation', { timeout: 70000 }, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'solipaw-native-ui-'))
  const secret = 'local-' + randomUUID()
  const paths = []
  const server = createServer(async (req, res) => {
    paths.push(req.url)
    for await (const chunk of req) void chunk
    if (req.headers['x-goog-api-key'] !== secret || req.headers.authorization) return res.writeHead(401).end()
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ models: [{ name: 'models/gemini-local', supportedGenerationMethods: ['generateContent'] }] }))
      return
    }
    const stream = req.url.endsWith('streamGenerateContent?alt=sse')
    const body = JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: stream ? 'Native reply' : 'OK' }] }, finishReason: 'STOP' }] })
    res.writeHead(200, { 'Content-Type': stream ? 'text/event-stream' : 'application/json' })
    res.end(stream ? 'data: ' + body + '\n\n' : body)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  })
  await open(dir, async ({ app, page, go, button }) => {
    await page.locator('#auth-language [lang="zh-CN"]').click()
    await page.getByTestId('skip-login').click()
    await go('chat')
    await button('配置模型').click()
    const protocol = page.locator('#provider-protocol')
    for (const [preset, api] of [['openai', 'openai-responses'], ['anthropic', 'anthropic-messages'], ['gemini', 'google-generative-ai']]) {
      await page.getByTestId('preset-' + preset).click()
      await button('使用原生接口').click()
      assert.equal(await protocol.inputValue(), api)
      await page.getByRole('img', { name: '工具调用', exact: true }).first().waitFor()
      if (preset === 'gemini') await page.getByText('https://generativelanguage.googleapis.com/v1beta', { exact: true }).waitFor()
      await button('取消').click()
    }
    // Keep the real system browser closed. Only exercise the main-process URL gate and cancellable callback.
    await app.evaluate(({ shell }) => {
      shell.openExternal = async url => { globalThis.testProviderAuth = new URL(url).origin + new URL(url).pathname }
    })
    await page.getByTestId('preset-openrouter').click()
    await page.getByTestId('authorize-openrouter').click()
    await button('取消授权').waitFor()
    for (let i = 0; i < 50 && !await app.evaluate(() => globalThis.testProviderAuth); i++) await page.waitForTimeout(50)
    assert.equal(await app.evaluate(() => globalThis.testProviderAuth), 'https://openrouter.ai/auth')
    await button('取消授权').click()
    await button('取消').click()
    await page.getByTestId('add-provider').click()
    await protocol.selectOption('google-generative-ai')
    await page.locator('#provider-name').fill('Gemini local fixture')
    await page.locator('#provider-base-url').fill('http://127.0.0.1:' + server.address().port + '/v1beta')
    await page.locator('#provider-api-key').fill(secret)
    await page.getByTestId('discover-models').click()
    await button('gemini-local').click()
    await page.getByTestId('test-model').click()
    await page.getByText('连接成功', { exact: true }).waitFor()
    await page.getByTestId('save-provider').click()
    await page.getByTestId('edit-provider').click()
    assert.equal(await protocol.inputValue(), 'google-generative-ai')
    await protocol.selectOption('openai-chat')
    assert.equal(await page.getByTestId('test-model').isDisabled(), true)
    assert.equal(await page.getByTestId('save-provider').isDisabled(), true)
    await button('取消').click()
    await page.getByTestId('return-to-chat').click()
    await page.getByLabel('消息', { exact: true }).fill('Fixture')
    await button('发送').click()
    await page.getByTestId('assistant-message').getByText('Native reply').waitFor()
    assert.deepEqual(paths, ['/v1beta/models?pageSize=500', '/v1beta/models/gemini-local:generateContent', '/v1beta/models/gemini-local:streamGenerateContent?alt=sse'])
  })
})

test('chat browser picker switches targets, connects both services and restores the chosen profile', { timeout: 60000 }, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'solipaw-browser-ui-'))
  const key = randomUUID()
  const requests = []
  const server = createServer((req, res) => {
    requests.push(req.url)
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/api/v2/browser-profile/list' && req.headers.authorization === 'Bearer ' + key) {
      res.end(JSON.stringify({ code: 0, data: { list: [{ profile_id: 'ads-1', name: 'Orchid', profile_no: 1 }] } }))
    } else if (req.url === '/browser/list' && req.headers['x-api-key'] === key) {
      res.end(JSON.stringify({ success: true, data: { list: [{ id: 'bit-1', name: 'Cedar', seq: 2 }] } }))
    } else res.writeHead(403).end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const endpoint = 'http://127.0.0.1:' + server.address().port
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  })
  await open(dir, async ({ page, button, go }) => {
    await page.locator('#auth-language [lang="zh-CN"]').click()
    await page.getByTestId('skip-login').click()
    await go('chat')
    const picker = button('选择浏览器')
    const config = page.getByLabel('选择浏览器配置', { exact: true })
    const menu = name => page.getByRole('menuitem', { name })
    const input = page.getByLabel('消息', { exact: true })
    await input.fill('Browser draft')
    await picker.getByText('默认浏览器').waitFor()
    await config.getByText('默认配置').waitFor()
    const composer = page.getByTestId('new-conversation-page')
    assert.deepEqual(await composer.getByRole('combobox').evaluateAll(items => items.map(item => item.getAttribute('aria-label'))),
      ['对话分组', '选择浏览器配置'])
    await picker.click()
    await page.getByText('本地浏览器', { exact: true }).waitFor()
    const local = menu(/Google Chrome|Microsoft Edge|Chromium/).first()
    if (await local.count()) {
      const name = await local.innerText()
      await local.click()
      await picker.getByText(name).waitFor()
      assert.equal(await config.count(), 0)
      await picker.click()
      await menu('默认浏览器').click()
      await config.waitFor()
      await picker.click()
    }
    for (const [browser, profile] of [['AdsPower', 'Orchid'], ['比特浏览器', 'Cedar']]) {
      await menu(browser).click()
      await page.getByRole('dialog', { name: '连接 ' + browser }).waitFor()
      assert.equal(await button('用于当前对话').isDisabled(), true)
      await page.locator('#browser-endpoint').fill(endpoint)
      if (browser === 'AdsPower') {
        await button('连接服务').click()
        await page.getByRole('alert').filter({ hasText: '密钥和权限' }).waitFor()
      }
      await page.locator('#browser-key').fill(key)
      await button('连接服务').click()
      await page.getByRole('button', { name: new RegExp(profile) }).click()
      await button('用于当前对话').click()
      await picker.getByText(browser + ' · ' + profile).waitFor()
      assert.equal(await config.count(), 0)
      assert.equal(await input.inputValue(), 'Browser draft')
      if (browser === 'AdsPower') await picker.click()
    }
    await button('保存对话草稿').click()
    await page.waitForURL(/#\/chat\/[a-z0-9-]+/)
    await picker.getByText('比特浏览器 · Cedar').waitFor()
  })
  await open(dir, async ({ page, button, go }) => {
    await go('chat')
    await page.getByRole('link', { name: 'Browser draft' }).click()
    const picker = button('选择浏览器')
    await picker.getByText('比特浏览器 · Cedar').waitFor()
    await picker.click()
    await page.getByRole('menuitem', { name: /AdsPower/ }).click()
    assert.equal(await page.locator('#browser-key').inputValue(), '')
    await button('连接服务').click()
    await page.getByText('Orchid', { exact: true }).waitFor()
    await button('取消').click()
    await picker.getByText('比特浏览器 · Cedar').waitFor()
    await picker.click()
    await page.getByRole('menuitem', { name: /比特浏览器/ }).click()
    await button('移除连接').click()
    await page.getByText(/第三方环境会保留/).waitFor()
    await page.getByRole('dialog').getByText('移除连接', { exact: true }).click()
    await picker.getByText('默认浏览器').waitFor()
    await page.getByLabel('选择浏览器配置', { exact: true }).getByText('默认配置').waitFor()
    assert.equal(await page.getByLabel('消息', { exact: true }).inputValue(), 'Browser draft')
  })
  assert.deepEqual(requests, ['/api/v2/browser-profile/list', '/api/v2/browser-profile/list', '/browser/list', '/api/v2/browser-profile/list'])
})

async function exportSheet(app, trigger, filename) {
  await app.evaluate(({ BrowserWindow }, savePath) => {
    const workbench = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().startsWith('solipaw-app://workbench/'))
    workbench.webContents.session.once('will-download', (_, item) => item.setSavePath(savePath))
  }, filename)
  await trigger.click()
  const book = new ExcelJS.Workbook()
  for (let i = 0; i < 125; i++) {
    try { await book.xlsx.readFile(filename); break }
    catch (cause) {
      if (i === 124) throw cause
      await new Promise(resolve => setTimeout(resolve, 40))
    }
  }
  assert.equal(book.worksheets.length, 1)
  return book.getWorksheet('Table')
}

// Read only real tool responses from Pi. Fixture scripts cannot supply data aliases.
function scriptedDataStep(turn, body) {
  const call = turn.script[turn.step - 1]
  if (!call) return { delta: { content: turn.answer }, finish_reason: 'stop' }
  const [name, args] = call
  const content = body.messages.at(-1).content
  let last
  if (typeof content === 'string' && content.startsWith('{')) {
    try { last = JSON.parse(content) } catch { /* An invalid response fails the transcript assertions. */ }
  }
  return {
    delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tool-' + turn.step, type: 'function', function: {
      name, arguments: JSON.stringify(args ? args(last, content) : {}),
    } }] }, finish_reason: 'tool_calls',
  }
}

test('connected browser chat opens the selected profile and waits for approval before sharing its snapshot', {
  timeout: 90000, skip: !process.env.SOLIPAW_TEST_CHROME_EXECUTABLE,
}, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'solipaw-connected-chat-'))
  const providerDir = path.join(dir, 'browser')
  const host = await chromium.launchPersistentContext(providerDir, {
    executablePath: process.env.SOLIPAW_TEST_CHROME_EXECUTABLE, headless: true,
    args: ['--remote-debugging-port=0', '--use-mock-keychain'],
  })
  const [port, route] = (await readFile(path.join(providerDir, 'DevToolsActivePort'), 'utf8')).trim().split('\n')
  const requests = []
  const opened = []
  const question = '请翻译“打开网页并读取编号”，不要执行。'
  const followUp = '现在按上一句里的要求做吧。'
  const continueAfterRevoke = Promise.withResolvers()
  const thirdPageRead = Promise.withResolvers()
  const releaseCollectionPage = Promise.withResolvers()
  let ledgerTurn
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
    response.setHeader('Content-Type', 'application/json')
    if (request.url === '/prices') {
      response.setHeader('Content-Type', 'text/html')
      const rows = [['00100', 'North', '10'], ['00101', 'South', '2'], ['00102', 'North', '20'],
        ['00102', 'North', '4'], ['55555', 'North', '5'], ['00777', 'South', '3']]
      return response.end('<table><tr><th>Batch</th><th>Zone</th><th>Cost</th></tr>' +
        rows.map(row => '<tr><td>' + row.join('</td><td>') + '</td></tr>').join('') + '</table>')
    }
    const catalog = request.url.match(/^\/catalog\/(\d+)$/)
    if (catalog) {
      const n = Number(catalog[1])
      if (n === 2 && ledgerTurn?.interrupt) await releaseCollectionPage.promise
      const rows = Array.from({ length: 8 }, (_, i) =>
        '<tr><td>' + String(n * 100 + i).padStart(5, '0') + '</td><td>' +
        (n === 3 && i === 7 ? '=1+1' : 'Sample-' + n + '-' + i) + '</td></tr>')
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      return response.end('<table><tr><th>Batch</th><th>Item</th></tr>' + rows.join('') +
        '<tr><td>00777</td><td>Common</td></tr></table>' +
        (n < 3 ? '<a href="/catalog/' + (n + 1) + '">Next</a>' : 'End'))
    }
    const ledger = request.url.match(/^\/ledger\/(\d+)$/)
    if (ledger) {
      const n = Number(ledger[1])
      response.setHeader('Content-Type', 'text/html')
      return response.end('<h1>Ledger ' + n + '</h1>' + (n < 16 ? '<a href="/ledger/' + (n + 1) + '">Next</a>' : 'End'))
    }
    if (request.url === '/') {
      response.setHeader('Content-Type', 'text/html')
      return response.end('<main>Sample reference 847</main><canvas width="260" height="70"></canvas>' +
        '<script>const c=document.querySelector("canvas").getContext("2d");c.fillStyle="white";c.fillRect(0,0,260,70);' +
        'c.fillStyle="black";c.font="36px Arial";c.fillText("HARBOR",12,49)</script>')
    }
    if (request.url === '/browser/list') return response.end(JSON.stringify({
      success: true, data: { list: [{ id: 'profile-1', name: 'Blue' }, { id: 'profile-2', name: 'Green' }] },
    }))
    if (request.url === '/browser/open') {
      opened.push(body.id)
      return response.end(JSON.stringify({ success: true, data: { ws: 'ws://127.0.0.1:' + port + route } }))
    }
    if (request.url === '/v1/models') return response.end(JSON.stringify({ data: [{ id: 'example/tools' }] }))
    if (request.url !== '/v1/chat/completions') return response.writeHead(404).end()
    requests.push(body)
    const journey = ledgerTurn ? ++ledgerTurn.step : 0
    if (ledgerTurn?.stale && journey > ledgerTurn.pages) {
      // The last approved read predates this delayed status. The model still claims success.
      await host.pages()[0].evaluate(() => {
        const notice = document.createElement('p')
        notice.setAttribute('role', 'alert')
        notice.textContent = 'Update failed'
        document.body.appendChild(notice)
      })
    }
    // Hold the next model response while the user withdraws the grant on page 3.
    if (ledgerTurn?.waitAt === journey) {
      thirdPageRead.resolve(body.messages.at(-1).content)
      await continueAfterRevoke.promise
    }
    const choice = ledgerTurn?.script ? scriptedDataStep(ledgerTurn, body)
      : ledgerTurn && journey > ledgerTurn.pages ? { delta: { content: ledgerTurn.answer }, finish_reason: 'stop' }
      : journey > 0 ? {
        delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'page' + journey, type: 'function', function: journey === 1
          ? { name: 'browser_snapshot', arguments: '{}' }
          : ledgerTurn.collect ? { name: 'browser_collect', arguments: JSON.stringify({
            pages: ledgerTurn.single ? 1 : 3, next: body.messages.at(-1).content.match(/link "Next" \[ref=((?:f\d+)?e\d+)\]/)?.[1],
          }) }
          : ledgerTurn.wait ? { name: 'browser_wait_for', arguments: JSON.stringify({ text: 'Ledger 4', timeoutMs: 800 }) }
          : { name: 'browser_click', arguments: JSON.stringify({
            target: body.messages.at(-1).content.match(/link "Next" \[ref=((?:f\d+)?e\d+)\]/)?.[1],
          }) },
        }] }, finish_reason: 'tool_calls',
      } : requests.length === 1 ? { delta: { content: 'Plain answer' }, finish_reason: 'stop' }
      : requests.length === 2 ? {
      delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'open1', type: 'function', function: {
        name: 'browser_navigate', arguments: JSON.stringify({ url: endpoint + '/' }),
      } }] },
      finish_reason: 'tool_calls',
    } : [4, 5, 7].includes(requests.length) ? {
      delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'read' + requests.length, type: 'function', function: { name: 'browser_snapshot', arguments: '{}' } }] },
      finish_reason: 'tool_calls',
    } : requests.length === 8 ? {
      delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'ocr', type: 'function', function: {
        name: 'browser_ocr', arguments: JSON.stringify({ target: body.messages.at(-1).content.match(/(v\d+) · canvas/)?.[1] }),
      } }] }, finish_reason: 'tool_calls',
    } : { delta: { content: requests.length === 9 ? 'Image checked' : requests.length === 6 ? 'Rechecked 847' : 'Verified 847' }, finish_reason: 'stop' }
    response.setHeader('Content-Type', 'text/event-stream')
    response.end('data: ' + JSON.stringify({ choices: [{ index: 0, ...choice }] }) + '\n\ndata: [DONE]\n\n')
  })
  t.after(async () => {
    continueAfterRevoke.resolve()
    releaseCollectionPage.resolve()
    await host.close()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const endpoint = 'http://127.0.0.1:' + server.address().port
  await open(path.join(dir, 'desktop'), async ({ app, page, button, go }) => {
    await page.locator('#auth-language [lang="zh-CN"]').click()
    await page.getByTestId('skip-login').click()
    await go('chat')
    const input = page.getByLabel('消息', { exact: true })
    await input.fill(question)
    await button('选择浏览器').click()
    await page.getByRole('menuitem', { name: '比特浏览器' }).click()
    await page.locator('#browser-endpoint').fill(endpoint)
    await button('连接服务').click()
    await page.getByRole('button', { name: /Green/ }).click()
    await button('用于当前对话').click()
    await button('配置模型').click()
    await page.getByTestId('add-provider').click()
    await page.locator('#provider-name').fill('Test tools')
    await page.locator('#provider-base-url').fill(endpoint + '/v1')
    await page.getByTestId('discover-models').click()
    await button('example/tools').click()
    await page.getByTestId('save-provider').click()
    await page.getByTestId('return-to-chat').click()
    await button('选择浏览器').getByText(/Green/).waitFor()
    assert.equal(await page.getByRole('switch', { name: '浏览器助手' }).count(), 0)
    await button('发送').click()
    await page.getByText('Plain answer', { exact: true }).waitFor()
    await button('重新生成').waitFor()
    assert.deepEqual(requests[0].tools.map(tool => tool.function.name).sort(), ['browser_navigate', 'browser_snapshot'])
    await input.fill(followUp)
    assert.deepEqual(opened, [])
    await button('发送').click()
    const approve = page.getByTestId('browser-agent-approve')
    await approve.waitFor({ timeout: 12000 })
    assert.deepEqual(opened, ['profile-2'])
    assert.equal(host.pages()[0].url(), endpoint + '/')
    await page.getByText('读取当前页面', { exact: true }).waitFor()
    assert.equal(requests.length, 2)
    assert.deepEqual(requests[1].messages.filter(message => message.role === 'user').map(message => message.content), [question, followUp])
    assert.doesNotMatch(JSON.stringify(requests), /Sample reference|profile-2|The host owns the browser|This turn is read-only/)
    await approve.click()
    await page.getByTestId('assistant-message').getByText('Verified 847').waitFor()
    assert.match(JSON.stringify(requests[2]), /Sample reference 847/)
    assert.match(JSON.stringify(requests[2].messages), /The host owns the browser/)
    assert(requests[2].tools.some(tool => tool.function.name === 'browser_click'))
    assert(requests[2].tools.some(tool => tool.function.name === 'browser_extract'))
    assert(requests[2].tools.some(tool => tool.function.name === 'browser_find'))
    assert.doesNotMatch(JSON.stringify(requests[2]), /browser_ocr|browser_screenshot|Visual regions|HARBOR/)
    await page.getByTestId('browser-agent-counts').filter({ hasText: /已读取 1 次.*已操作 1 次/ }).waitFor()
    assert.equal(await button('重新生成').count(), 0)
    await input.fill('Read the page again')
    await button('发送').click()
    await approve.waitFor()
    assert.deepEqual(opened, ['profile-2'])
    await go('proxies')
    await go('chat')
    await page.getByRole('link', { name: question }).click()
    await page.getByText('已停止生成', { exact: true }).waitFor()
    await page.getByTestId('recover-browser').waitFor()
    assert.equal(requests.length, 4)
    await page.getByTestId('recover-browser').click()
    await approve.waitFor()
    assert.deepEqual(requests[4].tools.map(tool => tool.function.name), ['browser_snapshot'])
    assert.match(JSON.stringify(requests[4].messages), /This turn is read-only/)
    assert.doesNotMatch(JSON.stringify(requests[4].messages), /The host owns the browser/)
    await approve.click()
    await page.getByText('Rechecked 847', { exact: true }).waitFor()
    assert.deepEqual(requests[5].tools.map(tool => tool.function.name).sort(), ['browser_snapshot', 'browser_wait_for'])
    assert.match(JSON.stringify(requests[5].messages), /This turn is read-only.*The host owns the browser/)
    assert.deepEqual(opened, ['profile-2'])

    await go('plugins')
    await page.getByTestId('plugin-solipaw.browser').getByRole('button', { name: '管理权限' }).click()
    await page.getByTestId('grant-ocr').click()
    await page.getByTestId('plugin-confirm').click()
    await page.getByTestId('plugin-confirm').waitFor({ state: 'hidden' })
    const dataPlugin = page.getByTestId('plugin-solipaw.data')
    await dataPlugin.getByText('已停用', { exact: true }).waitFor()
    await dataPlugin.getByRole('switch').click()
    await dataPlugin.getByText('已启用', { exact: true }).waitFor()
    await dataPlugin.getByRole('button', { name: '管理权限' }).click()
    for (const permission of ['analyze', 'export']) {
      const grant = page.getByTestId('grant-' + permission)
      assert.equal(await grant.getAttribute('aria-checked'), 'false')
      await grant.click()
    }
    await page.getByTestId('plugin-confirm').click()
    await page.getByTestId('plugin-confirm').waitFor({ state: 'hidden' })
    await go('chat')
    await page.getByRole('link', { name: question }).click()
    await page.getByText('Rechecked 847', { exact: true }).waitFor()
    await input.fill('Read the image on the page')
    await button('发送').click()
    await page.getByTestId('browser-agent-reads').click()
    await page.getByText(/本机识别后，仅将文字和置信度发送至/).waitFor()
    await page.getByText(/本机识别图片文字 v\d+ · canvas · 260×70/).waitFor()
    assert.equal(await page.getByTestId('browser-agent-reads').count(), 0)
    assert.equal(requests.length, 8)
    assert(requests[7].tools.some(tool => tool.function.name === 'browser_ocr'))
    assert.doesNotMatch(JSON.stringify(requests[7]), /browser_screenshot|HARBOR/)
    await approve.click()
    await page.getByText('Image checked', { exact: true }).waitFor({ timeout: 25_000 })
    assert.match(requests[8].messages.at(-1).content, /HARBOR/)
    assert.doesNotMatch(JSON.stringify(requests[8]), /data:image|image_url|base64/)

    await host.pages()[0].goto(endpoint + '/ledger/1')
    ledgerTurn = { step: 0, pages: 16, answer: 'Reached the end' }
    await input.fill('Follow Next through the ledger.')
    await button('发送').click()
    const extend = page.getByTestId('browser-agent-extend-budget')
    for (let step = 1; step <= 31; step++) {
      const panel = page.locator('[data-testid="browser-agent-progress"][data-phase="approval"]')
        .filter({ has: page.getByText('第 ' + step + ' 步', { exact: true }) })
      await panel.waitFor()
      // Leave the first offer unchecked. A new approval must start unchecked, too.
      if (step === 23 || step === 25) {
        await panel.getByText(/本轮最多追加 8 次模型请求，可能产生额外费用/).waitFor()
        assert.equal(await extend.getAttribute('aria-checked'), 'false')
        if (step === 25) {
          await extend.click()
          assert.equal(await extend.getAttribute('aria-checked'), 'true')
        }
      } else assert.equal(await extend.count(), 0)
      await panel.getByTestId('browser-agent-approve').click()
    }
    await page.getByText('Reached the end', { exact: true }).waitFor()
    assert.equal(requests.length, 26)
    assert.match(requests.at(-1).messages.at(-1).content, /Ledger 16/)
    assert.equal(host.pages()[0].url(), endpoint + '/ledger/16')
    assert.equal(await page.getByTestId('browser-agent-automatic-pages').count(), 0)

    await host.pages()[0].goto(endpoint + '/ledger/1')
    ledgerTurn = { step: 0, pages: 4, answer: 'Checked four pages', waitAt: 4 }
    await input.fill('Check the first four pages.')
    await button('发送').click()
    await approve.click()
    const offer = page.getByTestId('browser-agent-pagination-offer')
    await offer.getByText(endpoint + '/ledger/2', { exact: true }).waitFor()
    await offer.getByText(/含本次最多翻 20 次/).waitFor()
    assert.equal(await extend.count(), 0)
    await page.getByTestId('browser-agent-grant-pagination').click()
    await page.getByText('本轮自动翻页剩余 18 次', { exact: true }).waitFor()
    await host.pages()[0].waitForURL(endpoint + '/ledger/3')
    // Wait for the approved read to reach the model. Revoking during that read must discard its result.
    assert.match(await Promise.race([thirdPageRead.promise, new Promise((_, reject) => {
      globalThis.AbortSignal.timeout(7000).addEventListener('abort', () => reject(new Error('Missing page 3 read')), { once: true })
    })]), /Ledger 3/)
    await page.getByTestId('browser-agent-revoke-pagination').click()
    await page.getByTestId('browser-agent-revoke-pagination').waitFor({ state: 'hidden' })
    continueAfterRevoke.resolve()
    await offer.getByText(endpoint + '/ledger/4', { exact: true }).waitFor()
    assert.equal(host.pages()[0].url(), endpoint + '/ledger/3')
    await approve.click()
    await page.getByText('读取当前页面', { exact: true }).waitFor()
    await approve.click()
    await page.getByText('Checked four pages', { exact: true }).waitFor()
    assert.equal(requests.length, 31)
    assert.equal(host.pages()[0].url(), endpoint + '/ledger/4')
    assert.equal(await page.getByTestId('browser-agent-automatic-pages').textContent(), '已自动翻页 2 次')
    ledgerTurn = { step: 0, pages: 1, answer: 'Unverified success', stale: true }
    await input.fill('Check the status again.')
    await button('发送').click()
    await approve.click()
    await page.getByRole('alert').filter({ hasText: /页面在复查后发生变化/ }).waitFor()
    assert.equal(await page.getByText('Unverified success').count(), 0)
    await page.getByTestId('recover-browser').waitFor()
    assert.equal(requests.length, 33)
    ledgerTurn = { step: 0, pages: 1, answer: 'Update failed' }
    await page.getByTestId('recover-browser').click()
    await approve.click()
    await page.getByText('Update failed', { exact: true }).waitFor()
    assert.match(requests.at(-1).messages.at(-1).content, /Update failed/)
    assert.deepEqual(requests.at(-1).tools.map(tool => tool.function.name).sort(), ['browser_snapshot', 'browser_wait_for'])

    ledgerTurn = { step: 0, pages: 3, answer: 'Status checked twice', wait: true }
    await input.fill('Wait twice for the status on this page.')
    await button('发送').click()
    await approve.click()
    await page.getByTestId('browser-agent-wait').click()
    await page.getByText('Status checked twice', { exact: true }).waitFor()
    assert.equal(requests.length, 39)
    assert.equal(await page.getByTestId('browser-agent-revoke-reads').count(), 0)

    await host.pages()[0].goto(endpoint + '/catalog/1')
    ledgerTurn = { step: 0, pages: 2, collect: true, answer: 'Collected three pages' }
    await input.fill('Collect the table from three pages for local export.')
    await button('发送').click()
    await approve.click()
    const collection = page.getByTestId('collection-offer')
    await collection.getByText(endpoint + '/catalog/2', { exact: true }).waitFor()
    assert.equal(await approve.count(), 0)
    assert.equal(await page.getByTestId('browser-agent-grant-pagination').count(), 0)
    assert(requests.at(-1).tools.some(tool => tool.function.name === 'browser_collect'))
    await page.getByTestId('collection-approve').click()
    await page.getByText('Collected three pages', { exact: true }).waitFor({ timeout: 12_000 })
    await page.getByTestId('collection-result').getByText(/3\/3 页 · 27 行 · 2 行重复/).waitFor()
    assert.equal(host.pages()[0].url(), endpoint + '/catalog/3')
    assert.equal(requests.length, 42)
    assert.doesNotMatch(JSON.stringify(requests), /Sample-[23]-|=1\+1/)
    await page.getByTestId('collection-preview').click()
    const preview = page.getByTestId('collection-dialog')
    await preview.getByText(/共 27 行/).waitFor()
    assert.equal(await preview.locator('tbody tr').count(), 20)
    await preview.getByRole('button', { name: '下一页' }).click()
    assert.equal(await preview.locator('tbody tr').count(), 7)
    assert.deepEqual(await preview.locator('tbody tr').filter({ hasText: '=1+1' }).locator('td').allTextContents(),
      ['3', '00307', '=1+1'])
    const search = preview.getByRole('searchbox')
    await search.fill('common')
    await preview.getByText(/共 3 行/).waitFor()
    await preview.getByTestId('collection-unique').click()
    await preview.getByText(/共 1 行，/).waitFor()
    assert.deepEqual(await preview.locator('tbody tr td').allTextContents(), ['1', '00777', 'Common'])
    await search.fill('')
    await preview.getByText(/共 25 行/).waitFor()
    const sheet = await exportSheet(app, preview.getByTestId('collection-export'), path.join(dir, 'collected.xlsx'))
    assert.equal(sheet.rowCount, 26)
    assert.equal(sheet.columnCount, 2)
    assert.deepEqual(sheet.getRow(1).values.slice(1), ['Batch', 'Item'])
    assert.deepEqual(sheet.getRow(2).values.slice(1), ['00100', 'Sample-1-0'])
    assert.deepEqual(sheet.getRow(26).values.slice(1), ['00307', '=1+1'])
    assert(!sheet.getCell('B26').formula)
    await preview.getByTestId('collection-clear').click()
    await preview.getByTestId('collection-confirm-clear').click()
    await page.getByText('已清除本机表格。', { exact: true }).waitFor()
    assert.equal(await page.getByTestId('collection-preview').count(), 0)
    assert.equal(requests.length, 42)

    // Block the second document until the UI has revoked the grant. Only the first page is exportable.
    await host.pages()[0].goto(endpoint + '/catalog/1')
    ledgerTurn = { step: 0, pages: 2, collect: true, interrupt: true, answer: 'Stopped early' }
    await input.fill('Collect this table again, up to three pages.')
    await button('发送').click()
    await approve.click()
    await page.getByTestId('collection-approve').click()
    await page.getByTestId('collection-progress').getByText(/1\/3 页 · 9 行/).waitFor()
    await page.getByTestId('collection-stop').click()
    await page.getByTestId('collection-stop').waitFor({ state: 'hidden' })
    releaseCollectionPage.resolve()
    const partial = page.getByTestId('collection-result').filter({ hasText: '已采集部分表格' })
    await partial.getByText(/1\/3 页 · 9 行/).waitFor()
    await partial.getByTestId('collection-preview').click()
    await preview.getByText(/共 9 行/).waitFor()
    assert.equal(await preview.locator('tbody tr').count(), 9)
    assert.doesNotMatch(await preview.innerText(), /Sample-[23]-/)
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    // A fresh renderer sees the old result metadata, never data from a later reply in the same chat.
    await go('proxies')
    await go('chat')
    await page.getByRole('link', { name: question }).click()
    await page.getByTestId('collection-result').filter({ hasText: '3/3 页' }).getByTestId('collection-preview').click()
    await preview.getByText('表格已过期或已清除，请重新采集。', { exact: true }).waitFor()
    assert.equal(await preview.getByTestId('collection-export').count(), 0)
    assert.doesNotMatch(JSON.stringify(requests), /Sample-[23]-|=1\+1/)

    // The cleared result must not be offered. Join a new data set to the remaining partial result.
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    await host.pages()[0].goto(endpoint + '/prices')
    ledgerTurn = { step: 0, pages: 2, collect: true, single: true, answer: 'Collected prices' }
    await input.fill('Collect the price table on this page.')
    await button('发送').click()
    await approve.click()
    await page.getByTestId('collection-approve').click()
    await page.getByText('Collected prices', { exact: true }).waitFor()
    const modelCalls = requests.length
    await page.getByTestId('collection-preview').last().click()
    const tool = name => preview.getByTestId('collection-' + name)
    await tool('join').click()
    const options = tool('join-source')
    await options.waitFor()
    assert.equal(await options.locator('option').count(), 2)
    await options.selectOption({ index: 1 })
    await tool('join-leftColumn').selectOption('0')
    await tool('join-rightColumn').selectOption('0')
    await tool('total').filter({ hasText: /共 6 行/ }).waitFor()
    assert.deepEqual(await preview.locator('tbody tr').filter({ hasText: '55555' }).locator('td').allTextContents(),
      ['1', '—', '55555', 'North', '5', '', ''])
    await tool('join-kind').selectOption('inner')
    await tool('total').filter({ hasText: /共 5 行/ }).waitFor()
    await tool('filter').click()
    await tool('filter-column-0').selectOption('2')
    await tool('filter-op-0').selectOption('gte')
    assert(await tool('export').isDisabled())
    await tool('filter-value-0').fill('3')
    await tool('sort').click()
    await tool('sort-column-0').selectOption('2')
    await tool('sort-mode-0').selectOption('number')
    await tool('sort-direction-0').selectOption('desc')
    assert.deepEqual(await preview.locator('tbody tr td:nth-child(5)').allTextContents(), ['20', '10', '4', '3'])
    assert.deepEqual(await preview.locator('tbody tr td:last-child').allTextContents(),
      ['Sample-1-2', 'Sample-1-0', 'Sample-1-2', 'Common'])
    await tool('summary').click()
    await tool('summary-column').selectOption('2')
    await tool('summary-group').selectOption('1')
    assert.deepEqual(await preview.locator('tbody tr').first().locator('td').allTextContents(),
      ['North', '3', '3', '3', '3', '34', '11.333333', '4', '20'])
    const summarySheet = await exportSheet(app, tool('export'), path.join(dir, 'summary.xlsx'))
    assert.equal(summarySheet.rowCount, 3)
    assert.equal(summarySheet.getCell('F2').value, '34')
    assert.equal(summarySheet.getCell('F3').value, '3')
    await tool('settings-reset').click()
    await tool('join').click()
    await tool('total').filter({ hasText: /共 6 行/ }).waitFor()
    assert.equal(requests.length, modelCalls)
    assert.equal(await preview.locator('thead th').count(), 4)
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })

    // Enabling the plugin never shares a source. The user must select it for this message.
    const dataTools = request => (request.tools ?? []).map(tool => tool.function.name).filter(name => name.startsWith('data_'))
    assert(requests.every(request => !dataTools(request).length))
    const picker = page.getByTestId('data-tools-picker')
    const chooser = page.getByTestId('data-tools-dialog')
    const choose = async (...keys) => {
      await picker.click()
      await chooser.waitFor()
      await chooser.getByTestId('data-tools-source-3').waitFor()
      await chooser.locator('label').filter({ has: page.getByTestId('data-tools-source-3') })
        .getByText('Pi 浏览器助手', { exact: true }).waitFor()
      assert.equal(await chooser.getByTestId('data-tools-source-1').count(), 0, 'discarded source')
      for (const key of keys) {
        const checkbox = chooser.getByTestId('data-tools-' + key)
        assert.equal(await checkbox.getAttribute('aria-checked'), 'false')
        await checkbox.click()
      }
      await chooser.getByTestId('data-tools-apply').click()
      await chooser.waitFor({ state: 'hidden' })
    }
    const toolsOnly = requests.length
    const resultCard = page.getByTestId('data-result')
    const dataDialog = page.getByTestId('data-dialog')
    await choose('source-3')
    ledgerTurn = { step: 0, answer: 'Prepared price export', script: [
      ['data_list'],
      ['data_describe', last => ({ table: last?.tables?.[0]?.id })],
      ['data_filter', last => ({ table: last?.id, filters: [{ column: 2, op: 'gte', value: '4' }] })],
      ['data_sort', last => ({ table: last?.id, sort: [{ column: 2, mode: 'number', direction: 'desc' }] })],
      ['data_export', last => ({ table: last?.id })],
    ] }
    await input.fill('Filter costs of at least four, sort by decreasing cost and prepare Excel.')
    await button('发送').click()
    await page.getByText(ledgerTurn.answer, { exact: true }).waitFor()
    const analysis = requests.slice(toolsOnly)
    assert.equal(analysis.length, 6)
    assert.deepEqual(dataTools(analysis[0]), ['data_list'])
    const listed = JSON.parse(analysis[1].messages.at(-1).content).tables
    assert.equal(listed.length, 1)
    assert.equal(listed[0].rows, 6)
    assert.deepEqual(JSON.parse(analysis[2].messages.at(-1).content).headers, ['Batch', 'Zone', 'Cost'])
    const delivery = JSON.parse(analysis[5].messages.at(-1).content)
    assert.equal(delivery.rows, 4)
    assert.equal(delivery.prepared, true)
    assert.equal(delivery.saved, false)
    assert.doesNotMatch(JSON.stringify(analysis), /North|South|55555|00102|Sample-[123]-/)
    await resultCard.getByTestId('data-preview').click()
    await dataDialog.getByTestId('data-total').waitFor()
    assert.deepEqual(await dataDialog.locator('tbody tr td:last-child').allTextContents(), ['20', '10', '5', '4'])
    const prepared = await exportSheet(app, dataDialog.getByTestId('data-export'), path.join(dir, 'prepared.xlsx'))
    assert.equal(prepared.rowCount, 5)
    assert.equal(prepared.columnCount, 3)
    assert.deepEqual(prepared.getRow(1).values.slice(1), ['Batch', 'Zone', 'Cost'])
    assert.deepEqual(prepared.getRow(2).values.slice(1), ['00102', 'North', '20'])
    assert.deepEqual(prepared.getRow(5).values.slice(1), ['00102', 'North', '4'])
    await dataDialog.getByTestId('data-clear').click()
    await dataDialog.getByTestId('data-confirm-clear').click()
    await dataDialog.waitFor({ state: 'hidden' })
    assert.equal(requests.length, toolsOnly + 6, 'preview, export and clear are local')
    ledgerTurn = { step: 0, answer: 'No tables shared', script: [] }
    await input.fill('Continue without table access.')
    await button('发送').click()
    await page.getByText(ledgerTurn.answer, { exact: true }).waitFor()
    assert.deepEqual(dataTools(requests.at(-1)), [])

    // Current-turn access starts empty. Pi can discover the new table only after collection succeeds.
    await host.pages()[0].goto(endpoint + '/catalog/1')
    await choose('current')
    const combinedStart = requests.length
    ledgerTurn = { step: 0, answer: 'New catalog ready', script: [
      ['browser_snapshot'],
      ['browser_collect', (_, content) => ({ pages: 3, next: content.match(/link "Next" \[ref=((?:f\d+)?e\d+)\]/)?.[1] })],
      ['data_list'],
      ['data_filter', last => ({ table: last?.tables?.[0]?.id, filters: [{ column: 1, op: 'notEquals', value: 'Common' }] })],
      ['data_export', last => ({ table: last?.id })],
    ] }
    await input.fill('Collect all three pages, exclude the shared item, and prepare the table.')
    await button('发送').click()
    await approve.click()
    await page.getByTestId('collection-approve').click()
    await page.getByText(ledgerTurn.answer, { exact: true }).waitFor({ timeout: 12_000 })
    const combined = requests.slice(combinedStart)
    assert.equal(combined.length, 6)
    assert.deepEqual(dataTools(combined[0]), [])
    assert.deepEqual(dataTools(combined[1]), [])
    assert.deepEqual(dataTools(combined[2]), ['data_list'])
    const fresh = JSON.parse(combined[3].messages.at(-1).content).tables
    assert.equal(fresh.length, 1)
    assert.equal(fresh[0].rows, 27)
    assert.equal(JSON.parse(combined[5].messages.at(-1).content).rows, 24)
    assert.doesNotMatch(JSON.stringify(combined), /Sample-[23]-|=1\+1/)
    const lastReply = page.getByTestId('assistant-message').last()
    await lastReply.getByTestId('collection-result').waitFor()
    await lastReply.getByTestId('data-preview').click()
    await dataDialog.waitFor()
    const catalogBook = await exportSheet(app, dataDialog.getByTestId('data-export'), path.join(dir, 'catalog-data.xlsx'))
    assert.equal(catalogBook.rowCount, 25)
    assert.equal(catalogBook.getCell('A25').value, '00307')
    assert.equal(catalogBook.getCell('B25').value, '=1+1')
    assert(!catalogBook.getCell('B25').formula)
    assert.equal(requests.length, combinedStart + 6)
    await page.keyboard.press('Escape')
    await dataDialog.waitFor({ state: 'hidden' })

    // The three repeated catalog keys multiply matches. Only group names and statistics may leave the host.
    await choose('source-3', 'source-4')
    const aggregateStart = requests.length
    ledgerTurn = { step: 0, answer: 'Grouped amounts prepared', script: [
      ['data_list'],
      ['data_join', last => ({
        left: last?.tables?.find(entry => entry.rows === 6)?.id,
        right: last?.tables?.find(entry => entry.rows === 27)?.id,
        leftColumn: 0, rightColumn: 0, kind: 'inner',
      })],
      ['data_aggregate', last => ({ table: last?.id, column: 2, groupBy: 1 })],
      ['data_export', last => ({ table: last?.id })],
    ] }
    await input.fill('Join the selected tables by batch and summarize costs by zone.')
    await button('发送').click()
    await page.getByText(ledgerTurn.answer, { exact: true }).waitFor()
    const grouped = requests.slice(aggregateStart)
    assert.equal(grouped.length, 5)
    assert.equal(JSON.parse(grouped[1].messages.at(-1).content).tables.length, 2)
    assert.equal(JSON.parse(grouped[2].messages.at(-1).content).rows, 7)
    const totals = JSON.parse(grouped[3].messages.at(-1).content)
    assert.deepEqual(totals.summary.map(item => [item.group, item.count, item.sum]), [['North', 3, '34'], ['South', 4, '11']])
    assert.equal(JSON.parse(grouped[4].messages.at(-1).content).grouped, true)
    assert.doesNotMatch(JSON.stringify(grouped), /Sample-[123]-|=1\+1|55555|00102/)
    await lastReply.getByTestId('data-preview').click()
    await dataDialog.waitFor()
    const totalsBook = await exportSheet(app, dataDialog.getByTestId('data-export'), path.join(dir, 'grouped-data.xlsx'))
    assert.equal(totalsBook.rowCount, 3)
    assert.equal(totalsBook.getCell('A2').value, 'North')
    assert.equal(totalsBook.getCell('F2').value, '34')
    assert.equal(totalsBook.getCell('F3').value, '11')
    assert.equal(requests.length, aggregateStart + 5)
    await page.keyboard.press('Escape')
    await dataDialog.waitFor({ state: 'hidden' })
    // Clearing one of the source tables invalidates every derived view that depends on it.
    await page.getByTestId('collection-preview').last().click()
    await preview.getByTestId('collection-clear').click()
    await preview.getByTestId('collection-confirm-clear').click()
    await preview.waitFor({ state: 'hidden' })
    await lastReply.getByTestId('data-preview').click()
    await dataDialog.getByRole('alert').waitFor()
    assert.equal(await dataDialog.getByTestId('data-export').count(), 0)
    assert.equal(await dataDialog.locator('tbody').count(), 0)
    assert.equal(requests.length, aggregateStart + 5)
  })
  assert.equal(host.pages()[0].isClosed(), false)
})
