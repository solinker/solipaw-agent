import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { AgentHost, type ChatPlugin } from '../src/core/agent/host'
import { ChatRuns } from '../src/core/ai/chat-runs'
import { LocalChats } from '../src/core/ai/conversations'
import { ModelProviders } from '../src/core/ai/providers'
import { openLocalDatabase } from '../src/core/storage/db/database'
import { KeyValueRepository } from '../src/core/storage/repositories'
import { SecretBox } from '../src/core/storage/secret-box'

function fixture(name: string, calls: string[]): ChatPlugin {
  const id = 'test.' + name
  const entry = {
    name, label: name, description: name, parameters: { type: 'object', properties: {}, additionalProperties: false },
  }
  return {
    manifest: {
      id, name, description: name, format: 1, version: '1.0.0', author: 'Fixture',
      capabilities: [{ id: 'edit', name: 'Edit', description: 'Edit the fixture', required: false }],
    },
    permissions: [], enabled: true,
    permission: tool => tool === name ? null : tool === name + '_edit' ? 'edit' : undefined,
    create: () => ({
      plugin: {
        id,
        async entryTools() { return [entry, { ...entry, name: name + '_edit' }, { ...entry, name: name + '_unknown' }] },
        async open(_, publish) {
          publish({ type: 'plugin', pluginId: id, progress: { description: name } })
          return { tools: [{
            ...entry,
            async execute() {
              calls.push(name)
              return { content: [{ type: 'text', text: 'temporary-' + name }], details: undefined }
            },
          }] }
        },
        async close() { calls.push('release ' + name) },
      },
    }),
  }
}

test('two official capabilities share one chat turn and persist identities without replaying or recording tool data', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'solipaw-capabilities-'))
  const { db } = openLocalDatabase(dir)
  t.after(() => { db.$client.close(); rmSync(dir, { recursive: true, force: true }) })
  const requests: string[][] = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const payload = JSON.parse(Buffer.concat(chunks).toString())
    requests.push(payload.tools?.map((tool: { function: { name: string } }) => tool.function.name) ?? [])
    const name = ['calendar', 'inventory'][requests.length - 1]
    const delta = name ? { tool_calls: [{ index: 0, id: name, type: 'function', function: { name, arguments: '{}' } }] }
      : { content: 'Checked' }
    const frame = { choices: [{ index: 0, delta, finish_reason: name ? 'tool_calls' : 'stop' }] }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const calls: string[] = []
  const values = new KeyValueRepository(db)
  const scope = 'local'
  const host = new AgentHost(values, [fixture('calendar', calls), fixture('inventory', calls)])
  const runs = new ChatRuns(host)
  const models = new ModelProviders(db, new SecretBox(randomBytes(32)))
  const chats = new LocalChats(values, scope)
  const selection = models.save({
    scope, name: 'Fixture', baseURL: 'http://127.0.0.1:' + address.port + '/v1', models: ['test'], systemPrompt: '',
  }).defaultModel!
  const fields = { scope, selection, profileId: null, groupId: null }
  const signal = AbortSignal.timeout(15_000)
  const progress: string[] = []
  let id = ''
  for await (const event of runs.start(chats, models, { ...fields, message: 'Check the schedule and stock' }, signal)) {
    if (event.type === 'start') id = event.id
    if (event.type === 'plugin') progress.push(event.pluginId)
  }
  assert.deepEqual(requests, Array(3).fill(['calendar', 'inventory']))
  assert.deepEqual(calls, ['calendar', 'inventory', 'release calendar', 'release inventory'])
  const reply = chats.history(id).messages.at(-1)!
  assert.equal(reply.text, 'Checked')
  assert.deepEqual(progress, ['test.calendar', 'test.inventory'])
  assert.deepEqual(reply.pluginIds, progress)
  assert(!JSON.stringify(chats.history(id)).includes('temporary-'))
  assert.throws(() => runs.start(chats, models, { ...fields, id, retry: true }, signal), /不能自动重放/)
})
