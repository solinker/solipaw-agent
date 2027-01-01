import { DatasetRegistry } from '../src/core/agent/dataset-registry'
import { browserChat } from '../src/core/agent/browser'
import { AgentHost } from '../src/core/agent/host'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { call } from '@orpc/server'
import { chromium } from 'playwright-core'
import { browserPluginId, chatBrowserKey, type ChatBrowserTarget, type ChatMessage } from '@solipaw/api/desktop'
import { BrowserTasks } from '../src/core/agent/browser-task'
import { scopeOf } from '../src/core/ai/scope'
import { importChatConnections } from '../src/core/browsers/import-chat-connections'
import type { FingerprintLauncher } from '../src/core/browsers/fingerprint-launch'
import type { FingerprintProfile } from '@solipaw/contracts'
import { ModelProviders } from '../src/core/ai/providers'
import { LocalChats } from '../src/core/ai/conversations'
import { ChatRuns } from '../src/core/ai/chat-runs'
import { ChatBrowsers, installedBrowsers } from '../src/core/browsers/chat-browsers'
import { apiOrigin, providerProfiles, providerSocket } from '../src/core/browsers/chat-providers'
import type { FingerprintBrowsers } from '../src/core/browsers/fingerprint-browsers'
import { BrowserMirror } from '../src/core/browsers/mirror'
import type { CoreServices } from '../src/core/router/base'
import { chatRouter } from '../src/core/router/chat'
import { openLocalDatabase } from '../src/core/storage/db/database'
import { KeyValueRepository, SecretRepository } from '../src/core/storage/repositories'
import { SecretBox } from '../src/core/storage/secret-box'

async function listen(t: TestContext, handler: RequestListener) {
  const server = createServer(handler)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  return 'http://127.0.0.1:' + address.port
}

async function fixture(t: TestContext, launcher?: FingerprintLauncher, builtins = {} as FingerprintBrowsers) {
  const dir = await mkdtemp(path.join(tmpdir(), 'solipaw-chat-browsers-'))
  const { db } = openLocalDatabase(dir)
  const keyValues = new KeyValueRepository(db)
  const box = new SecretBox(randomBytes(32))
  const previous = new SecretRepository(db, box)
  const secrets = new SecretRepository(db, box, Date.now, 'chatBrowser')
  const browsers = new ChatBrowsers(dir, keyValues, secrets, () => {}, launcher)
  const tasks = new BrowserTasks(() => builtins, new BrowserMirror({ context: () => undefined }), undefined, browsers)
  const datasets = new DatasetRegistry((scope, id, permission) => plugins.allowed(scope, id, permission))
  const publisher = datasets.register(browserPluginId, 'read')
  const host: AgentHost = new AgentHost(keyValues, [browserChat(tasks, publisher)])
  const plugins = host.catalog
  const context = {
    chatBrowsers: browsers, datasets, models: new ModelProviders(db, box), keyValues, plugins,
    workspace: { local: true, owner: async () => 'local' },
    chatRuns: new ChatRuns(host, (scope, thread) => datasets.clear(scope, thread)),
  } as unknown as CoreServices
  const { scope } = await call(chatRouter.list, undefined, { context })
  t.after(async () => {
    datasets.clear()
    await browsers.reset()
    db.$client.close()
    await rm(dir, { recursive: true, force: true })
  })
  return { dir, previous, browsers, tasks, scope, keyValues, context, publisher }
}

test('browser services bind credentials to workspace, provider and endpoint, without leaking them to drafts', async t => {
  const { keyValues, scope, context, browsers } = await fixture(t)
  const apiKey = randomUUID()
  const seen: unknown[] = []
  const endpoint = await listen(t, async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    seen.push([req.url, req.headers['x-api-key'], JSON.parse(Buffer.concat(chunks).toString())])
    res.end(JSON.stringify({ success: true, data: { list: [{ id: 'bit-id', name: 'Forest', seq: 8, groupName: 'Test', password: 'private' }] } }))
  })
  const settings = { provider: 'bitbrowser' as const, endpoint, apiKey }
  const saved = await call(chatRouter.saveBrowser, { scope, settings }, { context })
  assert.equal(saved.hasKey, true)
  assert(!JSON.stringify(keyValues.entries('chatBrowser:')).includes(apiKey))
  assert.deepEqual(browsers.choices('other').connections, [])
  const query = { scope, settings: { id: saved.id, endpoint, provider: settings.provider }, page: 1 }
  const { profiles } = await call(chatRouter.browserProfiles, query, { context })
  assert.deepEqual(profiles, [{ id: 'bit-id', name: 'Forest', number: '8', group: 'Test' }])
  await assert.rejects(call(chatRouter.browserProfiles, { ...query, scope: 'other' }, { context }), /工作空间/)
  for (const changes of [{ endpoint: 'http://127.0.0.1:1' }, { provider: 'adspower' as const }]) {
    await assert.rejects(call(chatRouter.browserProfiles, { ...query, settings: { ...query.settings, ...changes } }, { context }), /失效/)
  }
  assert.deepEqual(seen, [['/browser/list', apiKey, { page: 1, pageSize: 50 }]])
  const browserTarget = { kind: 'connection' as const, connectionId: saved.id, profile: profiles[0] }
  const command = { action: 'saveDraft' as const, profileId: null,
    groupId: null, message: 'Start', browserTarget }
  await assert.rejects(call(chatRouter.change, { scope, command: { ...command, profileId: randomUUID() } }, { context }))
  const unknownField = { ...command, extra: true }
  await assert.rejects(call(chatRouter.change, { scope, command: unknownField }, { context }))
  const result = await call(chatRouter.change, { scope, command }, { context })
  assert.deepEqual(result.index.drafts[0].browserTarget, browserTarget)
  assert(!JSON.stringify(result).includes(apiKey))
  await call(chatRouter.removeBrowser, { scope, id: saved.id }, { context })
  await assert.rejects(browsers.open(scope, browserTarget, new AbortController().signal), /失效/)
  assert.deepEqual(browsers.choices(scope).connections, [])
})

test('previous service registrations and encrypted keys are imported just once for the matching account', async t => {
  const { dir, previous, browsers, keyValues } = await fixture(t)
  const id = randomUUID()
  const key = randomUUID()
  previous.put(id, key)
  const owner = 'fixture-account'
  const scope = scopeOf(owner)
  let received: string | undefined
  const endpoint = await listen(t, (req, res) => {
    received = req.headers.authorization
    res.end(JSON.stringify({ code: 0, data: { list: [] } }))
  })
  const data = { version: 4, owners: {
    [owner]: { connections: [
      { id, name: 'Saved', provider: 'adspower', details: { endpoint, provider: 'adspower' } },
      { id: randomUUID(), name: 'Unsafe', provider: 'bitbrowser', details: { endpoint: 'http://example.invalid:123', provider: 'bitbrowser' } },
    ] },
    other: { connections: [{ id: randomUUID(), name: 'Other', provider: 'bitbrowser', details: { endpoint, provider: 'bitbrowser' } }] },
  } }
  const file = path.join(dir, 'browser-settings.v4.json')
  await writeFile(file, JSON.stringify(data))
  const migrate = (scope: string) => importChatConnections(dir, scope, keyValues, previous, browsers)
  await migrate(scopeOf('local'))
  assert.deepEqual(browsers.choices(scopeOf('local')).connections, [])
  await Promise.all([migrate(scope), migrate(scope)])
  const saved = browsers.choices(scope).connections
  assert.equal(saved.length, 1)
  assert.equal(saved[0].name, 'Saved')
  assert.equal(saved[0].hasKey, true)
  assert(!JSON.stringify(keyValues.entries('chatBrowser:')).includes(key))
  await browsers.profiles(scope, saved[0], 0, new AbortController().signal)
  assert.equal(received, 'Bearer ' + key)
  await browsers.remove(scope, saved[0].id)
  await migrate(scope)
  assert.deepEqual(browsers.choices(scope).connections, [])
  assert.equal(await readFile(file, 'utf8'), JSON.stringify(data))
  assert.equal(previous.get(id), key)
})

test('removing a service or changing workspace cancels a pending profile request', { timeout: 5000 }, async t => {
  const { browsers, scope } = await fixture(t)
  for (const operation of ['remove', 'reset']) {
    const started = Promise.withResolvers<void>()
    const endpoint = await listen(t, () => { started.resolve() })
    const saved = browsers.save(scope, { endpoint, provider: 'bitbrowser' })
    const pending = browsers.profiles(scope, saved, 0, new AbortController().signal)
    const result = assert.rejects(pending)
    await started.promise
    if (operation === 'remove') await browsers.remove(scope, saved.id)
    else await browsers.reset()
    await result
  }
})

test('local providers reject remote addresses, bad sockets, redirects and leaked upstream errors', async t => {
  for (const value of ['https://example.invalid:50325', 'http://localhost:54345/api', 'http://key@127.0.0.1:1234', 'file:///tmp/test'])
    assert.throws(() => apiOrigin(value), /本机 API/)
  assert.equal(apiOrigin('http://local.adspower.net:50325/'), 'http://127.0.0.1:50325')
  let redirected = 0
  const endpoint = await listen(t, (req, res) => {
    if (req.url === '/browser/list') res.writeHead(302, { location: '/other' }).end()
    else if (req.url === '/browser/open') res.end(JSON.stringify({
      success: true, data: { ws: 'ws://bad.invalid:1234/devtools/browser/123', http: endpoint },
    }))
    else { redirected++; res.end('private') }
  })
  const settings = { provider: 'bitbrowser' as const, endpoint }
  const signal = new AbortController().signal
  await assert.rejects(providerProfiles(settings, 0, signal), /无法连接本地服务/)
  await assert.rejects(providerSocket(settings, 'id', signal), /数据格式/)
  assert.equal(redirected, 0)
})

test('AdsPower pages start at one, use bearer authentication and reuse an active profile', async t => {
  const requests: unknown[] = []
  const ws = 'ws://127.0.0.1:1234/devtools/browser/abc'
  const endpoint = await listen(t, async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    requests.push([req.method, req.url, req.headers.authorization, chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null])
    res.end(JSON.stringify({ code: 0, data: req.url?.endsWith('/list')
      ? { list: [{ profile_id: 'abc', profile_no: '123', name: 'Orange', group_name: 'A' }] }
      : { status: 'Active', ws: { puppeteer: ws } } }))
  })
  const settings = { provider: 'adspower' as const, endpoint, apiKey: 'test' }
  const signal = new AbortController().signal
  assert.deepEqual((await providerProfiles(settings, 0, signal)).profiles, [{ id: 'abc', name: 'Orange', group: 'A', number: '123' }])
  assert.equal(await providerSocket(settings, 'abc', signal), ws)
  assert.deepEqual(requests, [
    ['POST', '/api/v2/browser-profile/list', 'Bearer test', { page: '1', limit: '50' }],
    ['GET', '/api/v2/browser-profile/active?profile_id=abc', 'Bearer test', null],
  ])
})

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
test('the assistant reuses an isolated local browser, attaches to both providers, and leaves provider windows open', {
  skip: !executablePath, timeout: 45000,
}, async t => {
  const { browsers, scope, tasks, dir } = await fixture(t)
  const providerDir = path.join(dir, 'provider')
  const host = await chromium.launchPersistentContext(providerDir, {
    executablePath, headless: true, args: ['--remote-debugging-port=0', '--use-mock-keychain'],
  })
  t.after(() => host.close())
  const [port, route] = (await readFile(path.join(providerDir, 'DevToolsActivePort'), 'utf8')).trim().split('\n')
  const ws = 'ws://127.0.0.1:' + port + route
  const requests: [string, string | undefined][] = []
  const endpoint = await listen(t, async (req, res) => {
    if (req.url === '/') return res.end('<main>Selected profile</main>')
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
    requests.push([req.url ?? '', body.profile_id ?? body.id])
    if (req.url === '/browser/open') return res.end(JSON.stringify({ success: true, data: { http: '127.0.0.1:' + port } }))
    res.end(JSON.stringify({ code: 0, data: req.url?.includes('/active') ? { status: 'Inactive' } : { ws: { puppeteer: ws } } }))
  })
  await host.pages()[0].goto(endpoint)
  const launch = chromium.launchPersistentContext.bind(chromium)
  t.mock.method(chromium, 'launchPersistentContext', (folder, options) => {
    assert.equal(folder, path.join(dir, scope, 'chrome'))
    assert.equal(options.executablePath, installedBrowsers().chrome)
    return launch(folder, { ...options, executablePath, headless: true, args: ['--use-mock-keychain'] })
  })
  const open = async (target: ChatBrowserTarget) => {
    const id = randomUUID()
    const controller = new AbortController()
    const task = tasks.create(scope, id, target, () => controller.abort())
    try {
      await task.open(controller.signal, progress => {
        if (progress.phase === 'approval') task.control({ scope, id, replyId: randomUUID(), action: 'approve', requestId: progress.requestId })
      })
      const context = browsers.current(scope, target)!
      if (target.kind === 'connection') {
        assert.equal(task.origin(), endpoint)
        assert.match(await task.call('browser_snapshot', {}), /Selected profile/)
      }
      const other = tasks.create(scope, randomUUID(), target, () => {})
      await assert.rejects(other.open(controller.signal, () => {}), /其他任务/)
      await other.close()
      return context
    } finally {
      await task.close()
    }
  }
  if (installedBrowsers().chrome) {
    const local = { kind: 'local', browser: 'chrome' } as const
    const context = await open(local)
    assert.equal(await open(local), context)
    assert.equal(browsers.activeCount(), 1)
  }
  for (const provider of ['adspower', 'bitbrowser'] as const) {
    const service = browsers.save(scope, { provider, endpoint })
    const profile = { name: 'Sample', id: provider + '-demo', number: '10', group: '' }
    const target = { kind: 'connection', connectionId: service.id, profile } as const
    assert.notEqual(chatBrowserKey(target), chatBrowserKey({ ...target, profile: { ...profile, id: 'different' } }))
    const context = await open(target)
    assert.equal(await open(target), context)
    await browsers.remove(scope, service.id)
    assert.equal(browsers.current(scope, target), undefined)
    assert.equal(host.pages()[0].isClosed(), false)
  }
  assert.deepEqual(requests.filter(([url]) => url.startsWith('/api/') || url.startsWith('/browser/')), [
    ['/api/v2/browser-profile/active?profile_id=adspower-demo', undefined],
    ['/api/v2/browser-profile/start', 'adspower-demo'], ['/browser/open', 'bitbrowser-demo'],
  ])
  await browsers.reset()
  assert.equal(browsers.activeCount(), 0)
})

async function scriptedChat(t: TestContext) {
  const profiles: FingerprintProfile[] = []
  const { context, scope } = await fixture(t, {
    async resolve(_owner: string, profile: FingerprintProfile) {
      profiles.push(profile)
      throw new Error('fixture: kernel not installed')
    },
  } as unknown as FingerprintLauncher)
  const tools: string[][] = []
  const model: { call?: 'browser_navigate' | 'browser_snapshot' } = {}
  const endpoint = await listen(t, async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString())
    tools.push(body.tools?.map((tool: { function: { name: string } }) => tool.function.name).sort() ?? [])
    // Script only the model output. The fixture must never route by the wording of the message.
    const choice = model.call ? {
      delta: { tool_calls: [{ index: 0, id: 'open', type: 'function', function: {
        name: model.call, arguments: JSON.stringify(model.call === 'browser_navigate' ? { url: 'https://example.invalid' } : {}),
      } }] }, finish_reason: 'tool_calls',
    } : { delta: { content: 'Plain text' }, finish_reason: 'stop' }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end('data: ' + JSON.stringify({ choices: [{ index: 0, ...choice }] }) + '\n\ndata: [DONE]\n\n')
  })
  const selection = context.models.save({
    scope, name: 'Local model', baseURL: endpoint + '/v1', models: ['test'], systemPrompt: '',
  }).defaultModel!
  const fields = { scope, selection, profileId: null, groupId: null }
  async function send(input: { id?: string; message?: string; retry?: boolean; recover?: true }, leave = false) {
    const stream = await call(chatRouter.send, { ...fields, ...input }, { context })
    let id = ''
    for await (const event of stream) {
      if (event.type === 'start') {
        id = event.id
        if (leave) await call(chatRouter.leave, { scope, id, replyId: event.history.messages.at(-1)!.id }, { context })
      }
      if (event.type === 'finish') return { id, reply: event.history.messages.at(-1)! }
    }
    throw new Error('missing finish event')
  }
  return { context, scope, profiles, model, tools, send }
}

test('only a permitted model tool call can start the browser while the conversation is open', async t => {
  const { profiles, model, tools, send } = await scriptedChat(t)
  const plain = await send({ message: '把“打开浏览器访问 https://example.invalid”翻译成英文。' }, true)
  assert.equal(plain.reply.text, 'Plain text')
  assert.equal(plain.reply.pluginIds, undefined)
  await send({ id: plain.id, retry: true })
  const followUp = '按刚刚说的做吧。'
  const text = await send({ message: followUp })
  assert.equal(text.reply.text, 'Plain text')
  assert.equal(text.reply.pluginIds, undefined)
  model.call = 'browser_navigate'
  const late = await send({ message: followUp }, true)
  assert.equal(late.reply.status, 'stopped')
  assert.equal(profiles.length, 0)
  const open = await send({ message: followUp })
  assert.equal(open.reply.browserKey, 'builtin')
  assert.deepEqual(open.reply.pluginIds, ['solipaw.browser'])
  assert.match(open.reply.error ?? '', /默认浏览器/)
  assert.equal(profiles[0].id, open.id)
  assert.equal(profiles[0].kernel, 'm159')
  assert.deepEqual(profiles[0].sync, [])
  await assert.rejects(send({ id: open.id, retry: true }), /不能自动重放/)
  await send({ id: open.id, message: followUp })
  assert.equal(profiles[1].config.seed, profiles[0].config.seed)
  const names = ['browser_navigate', 'browser_snapshot']
  assert.deepEqual(tools, [names, [], names, names, names, names])
})

test('disabling the browser plugin keeps ordinary messages available and blocks recovery before sending', async t => {
  const { context, scope, profiles, tools, send } = await scriptedChat(t)
  context.plugins.change({ scope, revision: 0, command: { action: 'toggle', id: 'solipaw.browser', enabled: false } })
  const text = await send({ message: 'Draft a note' })
  assert.equal(text.reply.text, 'Plain text')
  assert.equal((await send({ message: '/summary' })).reply.text, 'Plain text')
  await assert.rejects(send({ id: text.id, message: 'Check', recover: true }), /启用浏览器插件/)
  assert.deepEqual(tools, [[], []])
  assert.deepEqual(profiles, [])
})

test('recovery waits for a permitted tool call and never publishes unverified results', async t => {
  const { profiles, model, tools, send } = await scriptedChat(t)
  for (const call of [undefined, 'browser_navigate', 'browser_snapshot'] as const) {
    model.call = 'browser_snapshot'
    const open = await send({ message: 'Check the catalog' })
    const before = profiles.length
    model.call = call
    const { reply } = await send({ id: open.id, message: 'Check the previous task', recover: true })
    assert.deepEqual(tools.at(-1), ['browser_snapshot'])
    if (call === 'browser_snapshot') {
      assert.equal(reply.browserKey, 'builtin')
      assert.equal(profiles.length, before + 1)
    } else {
      assert.equal(profiles.length, before)
      assert.equal(reply.pluginIds, undefined)
      assert.equal(reply.status, 'error')
      assert.equal(reply.text, '')
      if (!call) assert.match(reply.error ?? '', /最新页面快照/)
    }
  }
})

test('a browser submission reaches SQLite before the site receives it, even before the next progress event', {
  skip: !executablePath, timeout: 25_000,
}, async t => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const { context, keyValues, scope } = await fixture(t, undefined, {
    agentContext: async () => page.context(), mirrorContext: () => page.context(),
  } as unknown as FingerprintBrowsers)
  let id = '', replyId = '', submitted = 0
  let persisted: ChatMessage | undefined, recovered: ChatMessage | undefined
  await page.route('**/*', route => {
    if (route.request().method() === 'POST') {
      submitted++
      // Hold the navigation until we have read the checkpoint without the live ChatRuns overlay.
      persisted = keyValues.entries<ChatMessage>('chat:' + scope + ':messages:' + id + ':')
        .find(row => row.value.id === replyId)?.value
      recovered = new LocalChats(keyValues, scope).history(id).messages.at(-1)
      return route.fulfill({ contentType: 'text/html', body: '<p>Recorded</p>' })
    }
    return route.fulfill({ contentType: 'text/html', body:
      '<form method="post"><button>Reserve</button><input value="private-fixture"></form>' })
  })
  await page.goto('https://example.invalid/reserve')
  let request = 0
  const endpoint = await listen(t, async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const payload = JSON.parse(Buffer.concat(chunks).toString())
    const target = String(payload.messages.at(-1)?.content).match(/button "Reserve" \[ref=(\w+)\]/)?.[1]
    const step = ++request
    const choice = step > 2 ? { delta: { content: 'Checked' }, finish_reason: 'stop' } : {
      delta: { tool_calls: [{ index: 0, id: 'step-' + step, type: 'function', function: {
        name: step === 1 ? 'browser_snapshot' : 'browser_click', arguments: JSON.stringify(step === 1 ? {} : { target }),
      } }] }, finish_reason: 'tool_calls',
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end('data: ' + JSON.stringify({ choices: [{ index: 0, ...choice }] }) + '\n\ndata: [DONE]\n\n')
  })
  const selection = context.models.save({
    scope, name: 'Fixture', baseURL: endpoint + '/v1', models: ['test'], systemPrompt: '',
  }).defaultModel!
  const stream = await call(chatRouter.send, {
    scope, selection, profileId: randomUUID(), groupId: null, message: 'Reserve a seat',
  }, { context })
  for await (const event of stream) {
    if (event.type === 'start') {
      id = event.id
      replyId = event.history.messages.at(-1)!.id
    } else if (event.type === 'browser' && event.progress.phase === 'approval') {
      assert((await call(chatRouter.control, {
        scope, id, replyId, action: 'approve', requestId: event.progress.requestId,
      }, { context })).ok)
    } else if (event.type === 'finish') {
      assert.equal(event.history.messages.at(-1)?.status, 'complete')
    }
  }
  assert.equal(submitted, 1)
  assert.equal(persisted?.browserCheckpoint?.outcome, 'pending')
  assert.equal(persisted?.browserCheckpoint?.actions, 1)
  assert.equal(recovered?.browserCheckpoint?.outcome, 'uncertain')
  assert.doesNotMatch(JSON.stringify(persisted), /private-fixture|example\.invalid|\[ref=/)
})

test('the chat API lists only eligible related data sets without exposing cell values or bypassing access revocation', async t => {
  const { scope, context, keyValues, publisher } = await fixture(t)
  const chats = new LocalChats(keyValues, scope)
  const { TaskTable } = await import('@solipaw/task-data')
  const table = new TaskTable()
  table.append({ headers: ['Private heading'], rows: [['Private value']] })
  function save(id?: string) {
    const turn = chats.begin({ scope, id, message: 'Collect', selection: { providerId: randomUUID(), modelId: 'test' },
      groupId: null, profileId: null })
    turn.reply.collection = { ...table.stats, requested: 2, status: 'partial', reason: 'next' }
    turn.reply.status = 'complete'
    turn.checkpoint()
    const owner = { scope, id: turn.id, replyId: turn.reply.id }
    publisher.publish(owner, table, true)
    return owner
  }
  const a = save()
  const b = save(a.id)
  const c = save()
  const list = (key: typeof a) => call(chatRouter.taskTableSources, key, { context })
  const available = await list(a)
  assert.equal(available.length, 1)
  assert.equal(available[0].replyId, b.replyId)
  assert.equal(available[0].partial, true)
  assert.equal(available[0].ordinal, 2)
  assert(!JSON.stringify(available).includes('Private'))
  assert.deepEqual(await list(c), [])
  assert.deepEqual(await list({ ...a, replyId: c.replyId }), [])
  await call(chatRouter.change, { scope, command: { action: 'deleteDraft', id: c.id } }, { context })
  assert.equal(context.datasets.current(c, browserPluginId), undefined)
  assert.deepEqual(await list(a), available)
  await assert.rejects(list({ ...a, scope: 'other' }), /工作空间/)
  context.plugins.change({ scope, revision: 0, command: { action: 'toggle', id: 'solipaw.browser', enabled: false } })
  assert.deepEqual(await list(a), [])
  assert.equal(await call(chatRouter.taskTable, { ...b, unique: false }, { context }), null)
})
