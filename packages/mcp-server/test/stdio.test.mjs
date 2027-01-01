import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createSession } from '../src/session.js'

const entry = fileURLToPath(new URL('../src/stdio.js', import.meta.url))
const token = randomBytes(32).toString('base64url')

async function start(t, handler) {
  const requests = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const data of req) raw += data
    assert.equal(req.method, 'POST')
    assert.equal(req.url, '/v1/tool')
    assert.equal(req.headers['content-type'], 'application/json')
    assert(req.headers.authorization === 'Bearer ' + token)
    const payload = JSON.parse(raw)
    requests.push(payload)
    handler(res, payload)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const client = new Client({ name: 'solipaw-integration', version: '1' })
  const transport = new StdioClientTransport({
    command: process.execPath, args: [entry], stderr: 'pipe',
    env: {
      SOLIPAW_SESSION: server.address().port + '.' + token,
      NODE_USE_ENV_PROXY: '1', HTTP_PROXY: 'http://127.0.0.1:1', NO_PROXY: '',
    },
  })
  let stderr = ''
  transport.stderr.on('data', data => { stderr += data })
  t.after(async () => {
    await client.close()
    server.closeAllConnections()
    server.close()
    assert(!stderr.includes(token))
  })
  await client.connect(transport)
  return {
    client, requests,
    call: (name, args, signal) => client.callTool({ name, arguments: args }, undefined, { signal, timeout: 5000 }),
  }
}

test('a local short-lived session must be supplied at startup, never as a tool parameter', () => {
  for (const input of [undefined, '', '0.' + token, '65536.' + token, 'https://127.0.0.1:1.' + token, '1.' + token + '\n', '1.port']) {
    assert.throws(() => createSession(input), /SOLIPAW_SESSION/)
  }
  const result = spawnSync(process.execPath, [entry], { env: { SOLIPAW_SESSION: 'invalid.' + token }, encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert(!result.stderr.includes(token))
  assert.equal(result.stdout, '')
})

test('stdio declares eight tools and sends exact calls to the selected local session', { timeout: 10_000 }, async t => {
  const { client, requests, call } = await start(t, (res, payload) => res.end(JSON.stringify({ text: 'approved ' + payload.name })))
  const samples = {
    browser_snapshot: {}, browser_click: { target: 'e4' }, browser_type: { target: 'e3', text: '例子' },
    browser_select_option: { target: 'f2e5', values: ['Blue'] }, browser_navigate: { url: 'https://example.invalid/a' },
    browser_scroll: { direction: 'up' }, browser_hover: { target: 'e6' }, browser_wait_for: { text: 'Ready', timeoutMs: 10000 },
  }
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(tool => tool.name).sort(), Object.keys(samples).sort())
  for (const [name, args] of Object.entries(samples)) {
    const result = await call(name, args)
    assert.deepEqual(result.content, [{ type: 'text', text: 'approved ' + name }])
  }
  assert.deepEqual(requests, Object.entries(samples).map(([name, args]) => ({ name, arguments: args })))
})

test('invalid calls stay local, including credential-bearing URLs and unexpected fields', { timeout: 10_000 }, async t => {
  const { call, requests } = await start(t, res => res.end('{}'))
  for (const [name, args] of [
    ['browser_snapshot', { url: 'http://example.invalid' }], ['browser_click', { target: 'css' }],
    ['browser_type', { target: 'e1', text: token }], ['browser_type', { target: 'e1' }],
    ['browser_scroll', { direction: 'sideways' }], ['browser_hover', { target: false }],
    ['browser_navigate', { url: 'file:///tmp/file' }], ['browser_navigate', { url: 'https://user:pass@example.invalid' }],
    ['browser_wait_for', { text: 'a', timeoutMs: 10001 }], ['browser_wait_for', { text: 'a\n' }],
    ['browser_wait_for', { text: '  ' }], ['browser_select_option', { target: 'e4', values: [] }],
    ['browser_select_option', { target: 'e4', values: [1] }], ['browser_evaluate', { code: 'unsupported' }],
  ]) {
    const result = await call(name, args)
    assert(result.isError)
    assert(!JSON.stringify(result).includes(token))
  }
  assert.equal(requests.length, 0)
})

test('a failed, redirected or malformed call is not replayed and diagnostics stay private', { timeout: 10_000 }, async t => {
  const responses = [
    res => res.writeHead(403).end(JSON.stringify({ error: token })),
    res => res.writeHead(307, { location: 'http://127.0.0.1:' + res.socket.localPort + '/v1/tool' }).end(token),
    res => res.writeHead(422).end(JSON.stringify({ error: token })),
    res => res.end(JSON.stringify({ text: token })),
    res => res.end('not JSON'),
    res => res.end(JSON.stringify({ text: 'a'.repeat(210_000) })),
    res => res.destroy(),
  ]
  const { call, requests } = await start(t, res => responses[requests.length - 1](res))
  for (let i = 0; i < responses.length; i++) {
    const result = await call('browser_click', { target: 'e3' })
    assert.equal(requests.length, i + 1)
    assert(result.isError)
    assert(!JSON.stringify(result).includes(token))
    if (i === 2) assert.match(result.content[0].text, /不要自动重试/)
  }
})

for (const reason of ['abort', 'disconnect']) {
  test(reason + ' revokes a pending desktop request, concurrent calls never dispatch', { timeout: 10_000 }, async t => {
    const accepted = Promise.withResolvers()
    const closed = Promise.withResolvers()
    const { client, call, requests } = await start(t, res => {
      res.on('close', closed.resolve)
      accepted.resolve()
    })
    const controller = new globalThis.AbortController()
    const task = assert.rejects(call('browser_snapshot', {}, controller.signal))
    await accepted.promise
    const second = await call('browser_click', { target: 'e2' })
    assert(second.isError)
    assert.equal(requests.length, 1)
    if (reason === 'abort') controller.abort()
    else await client.close()
    await Promise.all([task, closed.promise])
    assert.equal(requests.length, 1)
  })
}
