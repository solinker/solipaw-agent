import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { call } from '@orpc/server'
import { ModelProviders, ModelRequestError } from '../src/core/ai/providers'
import { modelsRouter } from '../src/core/router/models'
import type { CoreServices } from '../src/core/router/base'
import { openLocalDatabase } from '../src/core/storage/db/database'
import { SecretBox } from '../src/core/storage/secret-box'

const scope = 'workspace'
const provider = { scope, name: 'Local', baseURL: 'http://127.0.0.1:11434/v1/', models: ['a', 'b'], systemPrompt: 'Be brief.' }
const messages = [{ role: 'user', text: 'Test' }] as const
const key = () => randomBytes(23).toString('hex')

async function collect(flow: AsyncIterable<unknown>) {
  let text = ''
  for await (const part of flow) text += part
  return text
}

function fixture(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), 'solipaw-models-'))
  const box = new SecretBox(randomBytes(32))
  let db = openLocalDatabase(dir).db
  t.after(() => {
    db.$client.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    get db() { return db },
    models: new ModelProviders(db, box),
    restart() {
      db.$client.close()
      db = openLocalDatabase(dir).db
      return new ModelProviders(db, box)
    },
  }
}

async function api(t: TestContext, listener: RequestListener) {
  const server = createServer(listener)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  return 'http://127.0.0.1:' + address.port + '/v1'
}

test('provider settings are scoped, encrypted, atomic, persistent and never expose stored keys', async t => {
  const f = fixture(t)
  const apiKey = key()
  const a = f.models.save({ ...provider, apiKey, models: ['a', 'b', 'a'], defaultModel: 'b' })
  const id = a.providers[0].id
  assert(!JSON.stringify(a).includes(apiKey))
  assert.deepEqual(a.providers[0].models, ['a', 'b'])
  assert.equal(a.providers[0].hasKey, true)
  assert.equal(a.providers[0].baseURL, provider.baseURL.slice(0, -1))
  const selected = { providerId: id, modelId: 'b' }
  assert.deepEqual(a.defaultModel, selected)
  const models = f.restart()
  assert.deepEqual(models.list(scope), a)
  assert.deepEqual(models.list('another').providers, [])
  assert.throws(() => models.prepare('another', selected), /已删除/)
  assert.throws(() => models.save({ ...provider, id, scope: 'another' }), /已删除/)
  assert.throws(() => models.setDefault({ scope, providerId: id, modelId: 'missing' }), /不可用/)
  assert.throws(() => models.save({ ...provider, id, baseURL: provider.baseURL + 'other' }), /更换服务地址/)
  assert.throws(() => models.discover({ scope, id, baseURL: 'https://example.invalid/v1' }), /更换服务地址/)
  const client = f.db.$client
  const stored = () => (client.prepare('SELECT ciphertext FROM secrets').get() as { ciphertext: Buffer }).ciphertext
  const first = stored()
  assert(!first.includes(apiKey))
  assert(!JSON.stringify(client.prepare('SELECT * FROM key_values').all()).includes(apiKey))
  models.save({ ...provider, id, name: 'Renamed' })
  assert.deepEqual(stored(), first)
  client.exec("CREATE TRIGGER write_failure BEFORE UPDATE ON key_values BEGIN SELECT RAISE(FAIL,'transaction interrupted'); END")
  assert.throws(() => models.save({ ...provider, id, apiKey: key() }), /transaction interrupted/)
  assert.deepEqual(stored(), first)
  client.exec('DROP TRIGGER write_failure')
  models.save({ ...provider, id, apiKey: key() })
  assert(!stored().equals(first))
  const b = models.save({ ...provider, name: 'Another' })
  assert.deepEqual(b.defaultModel, selected)
  assert.deepEqual(models.setDefault({ scope, providerId: id, modelId: 'a' }).defaultModel, { providerId: id, modelId: 'a' })
  const remaining = models.remove({ scope, id })
  assert.deepEqual(remaining.defaultModel, { providerId: b.providers[1].id, modelId: 'a' })
  assert.equal(client.prepare('SELECT * FROM secrets').get(), undefined)
  assert.deepEqual(models.remove({ scope, id: remaining.providers[0].id }).defaultModel, null)
})

test('the router rejects requests from a previous workspace, including discovery and connection tests', async t => {
  const { models } = fixture(t)
  let owner = 'local'
  const context = { models, workspace: { owner: async () => owner } } as unknown as CoreServices
  const { scope } = await call(modelsRouter.list, undefined, { context })
  const { providers } = await call(modelsRouter.save, { ...provider, scope, apiKey: key() }, { context })
  const id = providers[0].id
  owner = 'account'
  assert.deepEqual((await call(modelsRouter.list, undefined, { context })).providers, [])
  const connection = { scope, id, baseURL: provider.baseURL }
  await assert.rejects(call(modelsRouter.discover, connection, { context }), /工作空间/)
  await assert.rejects(call(modelsRouter.test, { ...connection, modelId: 'a' }, { context }), /工作空间/)
  await assert.rejects(call(modelsRouter.remove, { scope, id }, { context }), /工作空间/)
  owner = 'local'
  const baseURL = await api(t, (_req, res) => {
    owner = 'account'
    res.end(JSON.stringify({ data: [{ id: 'other workspace' }] }))
  })
  await assert.rejects(call(modelsRouter.discover, { scope, baseURL }, { context }), /工作空间/)
})

test('only HTTPS or loopback HTTP can be used, and protected settings never fall back to plaintext', t => {
  const { db, models } = fixture(t)
  for (const baseURL of ['http://example.com', 'http://localhost.invalid', 'ftp://localhost', 'file:///tmp',
    'https://me:secret@example.com', 'https://example.com/v1?key=x', 'https://example.com/#frag',
    'http://localhost@evil.test/', 'https://foo.test/a b', 'http://127.0.0.1.evil/'])
    assert.throws(() => models.save({ ...provider, baseURL }), /地址无效/)
  for (const apiKey of ['one two', 'bad\r\nkey', 'test\n']) assert.throws(() => models.save({ ...provider, apiKey }), /无效/)
  const locked = new ModelProviders(db, null)
  assert.equal(locked.list(scope).secretsAvailable, false)
  assert.throws(() => locked.save({ ...provider, apiKey: key() }), /加密不可用/)
  assert.equal(locked.list(scope).providers.length, 0)
  const stored = models.save({ ...provider, apiKey: key() })
  assert.throws(() => locked.prepare(scope, stored.defaultModel!), /加密不可用/)
  const wrong = new ModelProviders(db, new SecretBox(randomBytes(32)))
  assert.throws(() => wrong.prepare(scope, stored.defaultModel!), /解密/)
  const cleared = locked.save({ ...provider, id: stored.providers[0].id, apiKey: null, baseURL: 'http://[::1]/v1' })
  assert.equal(cleared.providers[0].hasKey, false)
  assert.equal(db.$client.prepare('SELECT * FROM secrets').get(), undefined)
})

test('discovery, connection testing and Pi use the chosen endpoint, model, key and complete text context', async t => {
  const f = fixture(t)
  const apiKey = key()
  const received: { path: string; authenticated: boolean; anonymous: boolean; body: Record<string, unknown> }[] = []
  const baseURL = await api(t, async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    received.push({
      path: req.url!, authenticated: req.headers.authorization === 'Bearer ' + apiKey,
      anonymous: !req.headers.authorization, body: body ? JSON.parse(body) : {},
    })
    if (req.url === '/v1/models') {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ data: [{ id: 'b' }, { id: 'b' }, { id: 'a' }, { id: null }] }))
    } else if (JSON.parse(body).stream) {
      res.setHeader('Content-Type', 'text/event-stream')
      for (const content of ['Hel', 'lo', '']) {
        res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: content ? null : 'stop' }] }) + '\n\n')
      }
      res.end('data: [DONE]\n\n')
    } else {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }] }))
    }
  })
  const catalog = f.models.save({ ...provider, baseURL, apiKey, defaultModel: 'b' })
  const models = f.restart()
  const connection = { scope, baseURL, id: catalog.providers[0].id }
  assert.deepEqual(await models.discover(connection), ['b', 'a'])
  assert.deepEqual(await models.test({ ...connection, modelId: 'b' }), { ok: true })
  const send = models.prepare(scope, catalog.defaultModel!)
  const replies = await collect(send([...messages, { role: 'assistant', text: 'Hi' }, { role: 'user', text: 'Next' }], new AbortController().signal))
  assert.equal(replies, 'Hello')
  assert.deepEqual(received.map(r => r.path), ['/v1/models', '/v1/chat/completions', '/v1/chat/completions'])
  assert(received.every(r => r.authenticated && !JSON.stringify(r.body).includes(apiKey)))
  assert.equal(received[1].body.model, 'b')
  assert.equal(received[1].body.max_tokens, 8)
  assert.equal(received[2].body.model, 'b')
  assert.deepEqual(received[2].body.messages, [
    { role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Test' },
    { role: 'assistant', content: 'Hi' }, { role: 'user', content: 'Next' },
  ])
  await models.test({ ...connection, modelId: 'a', apiKey: null })
  assert(received.at(-1)?.anonymous)
  await models.discover(connection)
  assert(received.at(-1)?.authenticated)
})

test('redirects, rejected requests and streamed provider errors neither retry nor leak secrets', async t => {
  const { models } = fixture(t)
  const apiKey = key()
  const paths: string[] = []
  const baseURL = await api(t, (req, res) => {
    paths.push(req.url!)
    if (req.url!.startsWith('/v1/redirect')) {
      res.writeHead(307, { Location: '/unexpected' }).end()
    } else if (req.url!.startsWith('/v1/stream-error')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.end('data: ' + JSON.stringify({ error: { message: apiKey, type: 'test', code: 'bad' } }) + '\n\n')
    } else {
      res.writeHead(401, { 'Content-Type': 'application/json', 'x-echo': apiKey })
      res.end(JSON.stringify({ error: { message: apiKey } }))
    }
  })
  const connection = { scope, baseURL, apiKey, modelId: 'a' }
  const protectedError = (value: unknown) => value instanceof ModelRequestError && !String(value.stack).includes(apiKey) && !value.cause
  await assert.rejects(models.discover({ ...connection, baseURL: baseURL + '/redirect' }), protectedError)
  await assert.rejects(models.test({ ...connection, baseURL: baseURL + '/redirect' }), protectedError)
  await assert.rejects(models.test(connection), error => protectedError(error) && /认证失败/.test(String(error)))
  for (const suffix of ['', '/stream-error']) {
    const catalog = models.save({ ...provider, apiKey, baseURL: baseURL + suffix, defaultModel: 'a' })
    const send = models.prepare(scope, catalog.defaultModel!)
    await assert.rejects(collect(send([...messages], new AbortController().signal)),
      error => protectedError(error) && (suffix !== '' || /认证失败/.test(String(error))))
  }
  assert.equal(paths.length, 5)
  assert(!paths.includes('/unexpected'))
})

test('stopping a streamed chat aborts the in-flight HTTP request', { timeout: 7000 }, async t => {
  const { models } = fixture(t)
  let disconnected!: () => void
  const closed = new Promise<void>(resolve => { disconnected = resolve })
  const baseURL = await api(t, (_req, res) => {
    res.once('close', disconnected)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: 'first' }, finish_reason: null }] }) + '\n\n')
  })
  const catalog = models.save({ ...provider, baseURL })
  const controller = new AbortController()
  const flow = models.prepare(scope, catalog.defaultModel!)([...messages], controller.signal)
  assert.equal((await flow.next()).value, 'first')
  controller.abort()
  await assert.rejects(flow.next(), /取消/)
  await closed
})

test('successful provider responses cannot echo credentials through model IDs or split text chunks', async t => {
  const { models } = fixture(t)
  const apiKey = key()
  const baseURL = await api(t, (req, res) => {
    if (req.url === '/v1/models') {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ data: [{ id: apiKey }, { id: 'Bearer ' + apiKey }, { id: 'a' }] }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const content of ['Before ', ...apiKey, ' and ' + apiKey, ' after ', apiKey[0], '']) {
      res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: content ? null : 'stop' }] }) + '\n\n')
    }
    res.end('data: [DONE]\n\n')
  })
  const a = models.save({ ...provider, baseURL, apiKey })
  assert.deepEqual(await models.discover({ scope, id: a.providers[0].id, baseURL }), ['a'])
  const send = models.prepare(scope, a.defaultModel!)
  const text = await collect(send([...messages], new AbortController().signal))
  assert(!text.includes(apiKey))
  assert.equal(text, 'Before •••••••• and •••••••• after ' + apiKey[0])
})

test('a non-streaming reply or interrupted stream is not silently accepted or retried', async t => {
  const { models } = fixture(t)
  let requests = 0
  const baseURL = await api(t, (_req, res) => {
    if (++requests === 1) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'unexpected' }, finish_reason: 'stop' }] }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: 'partial' }, finish_reason: null }] }) + '\n\n')
  })
  const a = models.save({ ...provider, baseURL })
  const send = models.prepare(scope, a.defaultModel!)
  await assert.rejects(collect(send([...messages], new AbortController().signal)), /有效的文本回复/)
  const stream = send([...messages], new AbortController().signal)
  assert.equal((await stream.next()).value, 'partial')
  await assert.rejects(stream.next(), /有效的文本回复/)
  assert.equal(requests, 2)
})

test('editing an endpoint invalidates old conversation selections without losing the new default', t => {
  const { models } = fixture(t)
  const first = models.save({ ...provider, apiKey: key(), defaultModel: 'b' })
  const previous = first.defaultModel!
  const edited = models.save({
    ...provider, id: previous.providerId, baseURL: 'https://new.example.com/v1', apiKey: key(),
  })
  assert.equal(edited.providers.length, 1)
  assert.notEqual(edited.defaultModel!.providerId, previous.providerId)
  assert.equal(edited.defaultModel!.modelId, 'b')
  assert.throws(() => models.prepare(scope, previous), /已删除/)
  assert.equal(typeof models.prepare(scope, edited.defaultModel!), 'function')
})

test('preset requests use the official discovery headers and short OpenAI connection probes', async t => {
  const { models } = fixture(t)
  const apiKey = key()
  const requests: { url: string; init: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    requests.push({ url: String(input), init })
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'a' }] })
    return Response.json({
      choices: [{ index: 0, message: { role: 'assistant', content: '' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 4, completion_tokens: 8, completion_tokens_details: { reasoning_tokens: 8 } },
    })
  })
  await models.discover({ scope, baseURL: 'https://api.anthropic.com/v1', apiKey })
  const headers = new Headers(requests[0].init.headers)
  assert.equal(requests[0].url, 'https://api.anthropic.com/v1/models')
  assert.equal(headers.get('x-api-key'), apiKey)
  assert.equal(headers.get('anthropic-version'), '2023-06-01')
  assert.equal(headers.get('authorization'), null)
  await models.discover({ scope, baseURL: 'https://example.invalid/api.anthropic.com/v1', apiKey })
  const custom = new Headers(requests[1].init.headers)
  assert.equal(custom.get('x-api-key'), null)
  assert.equal(custom.get('authorization'), 'Bearer ' + apiKey)
  assert.deepEqual(await models.test({ scope, baseURL: 'https://api.openai.com/v1', apiKey, modelId: 'gpt-5.4-mini' }), { ok: true })
  const body = JSON.parse(String(requests[2].init.body))
  assert.equal(body.max_completion_tokens, 8)
  assert.equal(body.max_tokens, undefined)
  assert(requests.every(request => request.init.redirect === 'error'))
  assert.equal(requests.length, 3)
})

for (const protocol of ['anthropic-messages', 'openai-responses', 'google-generative-ai'] as const) {
  test(protocol + ' discovers, tests and streams through its authenticated native endpoints', async t => {
    const apiKey = key()
    const f = fixture(t)
    const calls: { url: string; body: string; keyOK: boolean }[] = []
    const gemini = protocol === 'google-generative-ai'
    const claude = protocol === 'anthropic-messages'
    const baseURL = await api(t, async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      const url = req.url!
      const h = req.headers
      const keyOK = gemini ? h['x-goog-api-key'] === apiKey && !h.authorization
        : claude ? h['x-api-key'] === apiKey && h['anthropic-version'] === '2023-06-01' && !h.authorization
          : h.authorization === 'Bearer ' + apiKey
      calls.push({ url, body, keyOK })
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(gemini ? { models: [
          { name: 'models/a', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] },
        ] } : { data: [{ id: 'a' }] }))
        return
      }
      const item = { type: 'message', id: 'msg_test', role: 'assistant', content: [{ type: 'output_text', text: 'OK' }] }
      const candidate = { content: { role: 'model', parts: [{ text: 'OK' }] }, finishReason: 'STOP' }
      if (calls.length === 2) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(gemini ? { candidates: [candidate] } : claude
          ? { content: [{ type: 'text', text: 'OK' }] } : { status: 'completed', output: [item] }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      if (calls.length === 4) {
        const tool = { type: 'function_call', name: 'allowed_tool', call_id: 'call_01', id: 'fc_01', arguments: '{}' }
        const toolEvents = gemini ? [{ candidates: [{ finishReason: 'STOP', content: { role: 'model',
          parts: [{ functionCall: { name: 'allowed_tool', args: {} } }] } }] }] : claude ? [
          { type: 'message_start', message: { id: 'msg_tool', model: 'a', usage: {} } },
          { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_01', name: 'allowed_tool', input: {} } },
          { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 1 } },
          { type: 'message_stop' },
        ] : [
          { type: 'response.created', response: { id: 'resp_tool' } },
          { type: 'response.output_item.added', output_index: 0, item: { ...tool, arguments: '' } },
          { type: 'response.function_call_arguments.delta', output_index: 0, delta: '{}' },
          { type: 'response.output_item.done', output_index: 0, item: tool },
          { type: 'response.completed', response: { status: 'completed', output: [tool] } },
        ]
        for (const event of toolEvents) res.write(('type' in event ? 'event: ' + event.type + '\n' : '') + 'data: ' + JSON.stringify(event) + '\n\n')
        res.end()
        return
      }
      const events = gemini ? [{ candidates: [candidate] }] : claude ? [
        { type: 'message_start', message: { id: 'msg_test', model: 'a', usage: {} } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'OK' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
        { type: 'message_stop' },
      ] : [
        { type: 'response.created', response: { id: 'resp_test' } },
        { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } },
        { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'OK' },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response: { status: 'completed', output: [item] } },
      ]
      for (const event of events) res.write(('type' in event ? 'event: ' + event.type + '\n' : '') + 'data: ' + JSON.stringify(event) + '\n\n')
      res.end()
    })
    const saved = f.models.save({ ...provider, apiKey, baseURL, protocol })
    const models = f.restart()
    const connection = { scope, id: saved.providers[0].id, baseURL }
    assert.deepEqual(await models.discover(connection), ['a'])
    await models.test({ ...connection, modelId: 'a' })
    const generate = models.prepare(scope, saved.defaultModel!)
    assert.equal(await collect(generate([...messages], new AbortController().signal)), 'OK')
    const path = claude ? '/v1/messages' : '/v1/responses'
    assert.deepEqual(calls.map(c => c.url), gemini
      ? ['/v1/models?pageSize=500', '/v1/models/a:generateContent', '/v1/models/a:streamGenerateContent?alt=sse']
      : ['/v1/models', path, path])
    assert(calls.every(c => c.keyOK && !c.body.includes(apiKey)))
    assert(calls[2].body.includes('Test') && calls[2].body.includes(provider.systemPrompt))
    if (protocol === 'openai-responses') assert.equal(JSON.parse(calls[2].body).store, false)
    let verified = false
    let executed = 0
    const entries = ['allowed_tool', 'unavailable_tool'].map(name => ({
      name, label: name, description: name, parameters: { type: 'object', properties: {}, required: [] },
    }))
    assert.equal(await collect(generate([...messages], new AbortController().signal, [{
      id: 'test.tools',
      requiresVerification: false,
      feedback: { blocked: 'Blocked', openingFailed: 'Unavailable', unavailable: 'Try another tool' },
      async entryTools() { return entries },
      async open() {
        assert.equal(calls.length, 4, 'wait for the model tool call before opening')
        return {
          instructions: 'Local tool test',
          tools: entries.map(entry => ({
            ...entry,
            async execute() {
              executed++
              return { content: [{ type: 'text' as const, text: 'tool-result-fixture' }], details: undefined }
            },
          })),
        }
      },
      async beforeRequest() {},
      available: name => name === 'allowed_tool',
      async beforeTool(name) { return name === 'allowed_tool' },
      async verifyFinal() { verified = true },
      async close() {},
    }])), 'OK')
    assert(verified)
    assert.equal(executed, 1)
    assert(calls[4].body.includes('tool-result-fixture'))
    assert(calls[3].body.includes('allowed_tool') && !calls[3].body.includes('unavailable_tool'))
    assert.throws(() => models.save({ ...provider, ...connection, protocol: 'openai-chat' }), /协议/)
    if (gemini) assert.throws(() => models.save({ ...provider, protocol, models: ['../other?key=x'] }), /模型 ID/)
  })
}

test('OpenRouter PKCE uses one loopback callback, binds the pending key to the workspace and consumes it on save', async t => {
  const { createHash } = await import('node:crypto')
  const { OpenRouterAuth } = await import('../src/core/ai/openrouter-auth')
  const { isOpenRouterAuthorization } = await import('../src/main/security')
  const { openRouterEndpoint } = await import('@solipaw/contracts/ai-catalog')
  const apiKey = key()
  const launch = Promise.withResolvers<string>()
  let exchanged = false
  const auth = new OpenRouterAuth(url => launch.resolve(url), async (input, init) => {
    const params = new URL(await launch.promise).searchParams
    const body = JSON.parse(String(init?.body))
    exchanged = input === openRouterEndpoint + '/auth/keys' && init?.redirect === 'error' &&
      init.credentials === 'omit' && body.code === 'fixture-code' && body.code_challenge_method === 'S256' &&
      createHash('sha256').update(body.code_verifier).digest('base64url') === params.get('code_challenge')
    return Response.json({ key: apiKey })
  })
  t.after(() => auth.close())
  const f = fixture(t)
  const models = new ModelProviders(f.db, new SecretBox(randomBytes(32)), undefined, auth)
  const pending = models.authorizeOpenRouter(scope, new AbortController().signal)
  const login = new URL(await launch.promise)
  assert(isOpenRouterAuthorization(login.href))
  assert(!isOpenRouterAuthorization(login.href.replace('openrouter.ai', 'example.invalid')))
  assert(!isOpenRouterAuthorization(login.href.replace('localhost', 'example.invalid')))
  assert(!isOpenRouterAuthorization(login.href + '&callback_url=https://example.invalid'))
  const callback = new URL(login.searchParams.get('callback_url')!)
  assert.equal((await fetch(callback.origin + '/wrong')).status, 404)
  const response = await fetch(callback + '?code=fixture-code')
  assert.equal(response.status, 200)
  assert(!(await response.text()).includes('fixture-code'))
  const ticket = await pending
  assert(exchanged)
  assert.deepEqual(Object.keys(ticket), ['authorization'])
  const input = { ...provider, baseURL: openRouterEndpoint, ...ticket }
  assert.throws(() => models.save({ ...input, scope: 'another' }), /授权已失效/)
  assert.throws(() => models.save({ ...input, baseURL: 'https://example.invalid/v1' }), /授权已失效/)
  assert.throws(() => models.save({ ...input, apiKey: 'explicit' }), /授权已失效/)
  const saved = models.save(input)
  assert.equal(saved.providers[0].authorized, true)
  assert.equal(saved.providers[0].hasKey, true)
  assert.throws(() => models.save(input), /授权已失效/)
  const metadata = JSON.stringify(f.db.$client.prepare('SELECT * FROM key_values').all())
  assert(!metadata.includes(apiKey) && !metadata.includes(ticket.authorization))
  assert(!JSON.stringify(saved).includes(apiKey))
  const cleared = models.save({ ...provider, id: saved.providers[0].id, baseURL: openRouterEndpoint, apiKey: null })
  assert.equal(cleared.providers[0].authorized, undefined)
  assert.equal(cleared.providers[0].hasKey, false)
})

test('cancelling OAuth releases the callback port without making an exchange', async t => {
  const { OpenRouterAuth } = await import('../src/core/ai/openrouter-auth')
  const launch = Promise.withResolvers<string>()
  const auth = new OpenRouterAuth(url => launch.resolve(url), async () => assert.fail('unexpected exchange'))
  t.after(() => auth.close())
  const controller = new AbortController()
  const pending = auth.authorize(scope, controller.signal)
  const callback = new URL(await launch.promise).searchParams.get('callback_url')!
  controller.abort()
  await assert.rejects(pending, /授权已失效/)
  await assert.rejects(fetch(callback))
})

test('tool availability follows trusted catalog metadata, rejecting unsupported browser tasks before starting a turn', async t => {
  const { bundledAiCatalog } = await import('@solipaw/contracts/ai-catalog-seed')
  const catalog = structuredClone(bundledAiCatalog)
  const p = catalog.providers[0]
  p.models[0].toolsUnsupported = true
  const models = new ModelProviders(fixture(t).db, null, () => catalog)
  const saved = models.save({ ...provider, models: p.models.map(m => m.id), baseURL: p.baseURL, presetId: p.id })
  assert.equal(models.capabilities(scope)[0].models[0].toolsUnsupported, true)
  assert(models.capabilities(scope)[0].models[1].capabilities.includes('tools'))
  assert.throws(() => models.prepare(scope, saved.defaultModel!, true), /不支持工具调用/)
  assert.doesNotThrow(() => models.prepare(scope, saved.defaultModel!))
  const custom = models.save({ ...provider, presetId: p.id, models: p.models.map(m => m.id) })
  assert.deepEqual(models.capabilities(scope)[1].models, [])
  assert.doesNotThrow(() => models.prepare(scope, { providerId: custom.providers[1].id, modelId: p.models[0].id }, true))
})
