import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session-store'
import Commands from '@deepseek-ai/dsh-commands'
import SessionProjection from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { assertSupportedJsonSchema } from '@deepseek-ai/dsh-tools'
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { createLiveSession, MemorySessionDataService, scopedAgent } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as plugin from './index.js'

// --live is reserved for an isolated, intentionally prepared SoliPaw test page with a Save button.
const live = process.argv.includes('--live')
const button = process.env.SOLIPAW_TEST_BUTTON ?? 'Save'
const expected = process.env.SOLIPAW_TEST_EXPECT ?? 'Saved'
const requests = []
let server
if (!live) {
  const token = randomBytes(32).toString('base64url')
  server = createServer(async (req, res) => {
    assert(req.headers.authorization === 'Bearer ' + token)
    assert.equal(req.url, '/v1/tool')
    let body = ''
    for await (const chunk of req) body += chunk
    const payload = JSON.parse(body)
    requests.push(payload)
    const text = payload.name === 'browser_snapshot' ? '- button "Save" [ref=e4]' : '- button "Saved" [ref=e5]'
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  process.env.SOLIPAW_SESSION = server.address().port + '.' + token
}
const sessionSecret = process.env.SOLIPAW_SESSION?.split('.')[1]
assert(sessionSecret)
const ctx = new Context()
try {
  for (const service of [SessionStore, MemorySessionDataService, SessionProjection, SystemPrompt, Tools, NativeRegistry, Commands])
    await ctx.plugin(service)
  const session = await createLiveSession(ctx, { id: 'solipaw-test' })
  const agent = await scopedAgent(ctx, session)
  const other = await scopedAgent(ctx, await createLiveSession(ctx, { id: 'other' }))
  const fiber = await ctx.plugin(plugin)
  const signal = globalThis.AbortSignal.timeout(250_000)
  const command = async (input, user = agent) => (await ctx.commands.execute(user, '/solipaw ' + input, [], signal)).result
  const call = async (user, args) => (await ctx.tools.execute({
    calls: [{ type: 'tool-call', id: 'click', name: 'solipaw_browser_click', arguments: JSON.stringify(args) }],
    agent: user, signal,
  })).results[0].result
  assert(ctx.commands.find(agent, 'solipaw'))
  assert(!ctx.tools.get('solipaw_browser_click', agent))
  for (const input of ['setup', 'model', 'agent', '409', 'download', 'check http://127.0.0.1:8080/v1'])
    assert.equal((await command(input)).kind, 'success')
  assert.equal((await command('check https://example.com/?key=fake-secret')).kind, 'error')
  assert.equal((await command('snapshot')).kind, 'error')
  assert.equal((await command('connect')).kind, 'success')
  assert.equal((await command('connect', other)).kind, 'error')
  assert.equal(ctx.tools.getAll(agent).filter(tool => tool.name.startsWith('solipaw_browser_')).length, 8)
  for (const tool of ctx.tools.getAll(agent)) assertSupportedJsonSchema(tool.parameters)
  assert(!ctx.tools.get('solipaw_browser_click', other))
  assert((await call(other, { target: 'e4' })).isError)
  const snapshot = await command('snapshot')
  assert(snapshot.kind === 'success', 'DSH snapshot request failed')
  const line = snapshot.text.split('\n').find(line => line.includes('button ' + JSON.stringify(button) + ' [ref='))
  const target = line?.match(/\[ref=((?:f\d+)?e\d+)\]/)?.[1]
  assert(target, 'The test button must be present on the selected tab')
  const clicked = await call(agent, { target })
  assert(!clicked.isError && clicked.value.includes(expected), 'The approved action did not return its expected result')
  assert.equal((await command('disconnect')).kind, 'success')
  assert(!ctx.tools.get('solipaw_browser_click', agent))
  assert.equal((await command('snapshot')).kind, 'error')
  const events = session.snapshotEvents().filter(item => item.type.startsWith('command/'))
  assert(events.length > 16)
  assert(!JSON.stringify(events).includes('fake-secret') && !JSON.stringify(events).includes(sessionSecret))
  if (!live) assert.deepEqual(requests, [
    { name: 'browser_snapshot', arguments: {} }, { name: 'browser_click', arguments: { target: 'e4' } },
  ])
  await fiber.dispose()
  assert(!ctx.commands.find(agent, 'solipaw'))
  console.log('DSH Cordis verified: scoped tool registration, snapshot command, native tool click, disconnection and disposal.')
} finally {
  server?.close()
  await ctx.fiber.dispose()
}
