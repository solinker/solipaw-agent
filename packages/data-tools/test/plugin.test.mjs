import assert from 'node:assert/strict'
import test from 'node:test'
import { runPi } from '@solipaw/agent-core'
import { dataManifest, dataToolPermission, DataToolsPlugin } from '../dist/index.js'

const { AbortController, Response } = globalThis
const data = [
  {
    headers: ['SKU', 'Units', 'Note'],
    rows: [['001', '20', 'private-one'], ['002', '5', 'private-two'], ['003', '25.1', 'private-three']],
    pageNumbers: [1, 1, 2],
  },
  { headers: ['SKU', 'Zone'], rows: [['001', 'South'], ['003', 'North']], pageNumbers: [2, 3] },
]

function fixture(t, tables = data) {
  const grants = new Set(['read', 'analyze', 'export'])
  const sources = tables.map((table, i) => ({
    key: 'secret-' + i, ordinal: i + 1, partial: i !== 0, rows: table.rows.length,
    columns: table.headers.length, expiresAt: Date.now() + 60_000,
  }))
  const reads = []
  const results = []
  const progress = []
  const control = new AbortController()
  const host = {
    sources: () => sources,
    read(key) {
      reads.push(key)
      return tables[sources.findIndex(item => item.key === key)]
    },
    allowed: permission => grants.has(permission),
    result: result => results.push(result),
    progress: label => ({ label }),
  }
  const plugin = new DataToolsPlugin(host)
  t.after(() => plugin.close())
  async function open() {
    const { tools } = await plugin.open(control.signal, item => progress.push(item), { vision: false })
    const call = async (name, args) => {
      const result = await tools.find(tool => tool.name === name).execute('id', args)
      assert.equal(result.details, undefined)
      assert.doesNotMatch(JSON.stringify(result), /private-|secret-/)
      const output = JSON.parse(result.content[0].text)
      assert.equal(output.untrusted, true)
      return output
    }
    return { tools, call }
  }
  return { plugin, grants, sources, host, reads, results, progress, control, open }
}

test('a source can appear after registration without loading rows or activating the plugin early', async t => {
  const f = fixture(t)
  const original = f.sources.splice(0)
  const entries = await f.plugin.entryTools()
  assert.deepEqual(entries.map(entry => entry.name), ['data_list'])
  assert(!f.plugin.available('data_list'))
  f.sources.push(...original)
  assert(f.plugin.available('data_list'))
  assert(!f.plugin.available('data_filter'))
  const { call, tools } = await f.open()
  assert.equal(tools.length, 7)
  assert.deepEqual(new Set(tools.map(tool => dataToolPermission(tool.name))), new Set(dataManifest.capabilities.map(c => c.id)))
  assert.equal(dataToolPermission('constructor'), undefined)
  const listed = await call('data_list', {})
  assert.equal(listed.tables.length, 2)
  assert(!JSON.stringify(listed).includes('expiresAt'))
  assert.equal(listed.tables[1].partial, true)
  assert.deepEqual(await call('data_list', {}), listed)
  assert.deepEqual(f.reads, [])
  assert.deepEqual((await call('data_describe', { table: listed.tables[0].id })).headers, data[0].headers)
  assert.deepEqual(f.reads, ['secret-0'])
  assert.deepEqual(f.results, [])
})

test('filter, sort, join, aggregate and export use immutable local views and propagate every source', async t => {
  const f = fixture(t)
  const { call } = await f.open()
  const [a, b] = (await call('data_list', {})).tables
  const filtered = await call('data_filter', { table: a.id, filters: [{ column: 1, op: 'gte', value: '20' }] })
  assert.equal(filtered.rows, 2)
  f.results[0].table.rows[0][0] = 'changed'
  const sorted = await call('data_sort', { table: filtered.id, sort: [{ column: 1, mode: 'number', direction: 'desc' }] })
  assert.deepEqual(f.results[1].table.rows.map(row => row[0]), ['003', '001'])
  const joined = await call('data_join', { left: sorted.id, right: b.id, leftColumn: 0, rightColumn: 0, kind: 'inner' })
  assert(joined.partial)
  assert.deepEqual(f.results[2].table.rightPageNumbers, [3, 2])
  const summary = await call('data_aggregate', { table: joined.id, column: 1, groupBy: 4 })
  assert.deepEqual(summary.summary.map(row => [row.group, row.sum]), [['North', '25.1'], ['South', '20']])
  assert.equal(summary.truncated, false)
  assert.deepEqual(f.results[3].table.pageNumbers, [])
  const exported = await call('data_export', { table: summary.id })
  assert(exported.prepared && !exported.saved)
  assert(exported.partial)
  assert(f.results[4].summary)
  assert.deepEqual(f.results[4].sources, f.sources)
  assert.deepEqual(f.results[4].table, f.results[3].table)
  assert.deepEqual(f.results.map(r => r.operation), ['filter', 'sort', 'join', 'aggregate', 'export'])
  await f.plugin.verifyFinal()
  f.sources.pop()
  await assert.rejects(call('data_export', { table: summary.id }))
  await assert.rejects(f.plugin.verifyFinal())
  assert.equal(f.results.length, 5)
})

test('aliases do not transfer between turns, and bounded intermediate views cannot be resurrected', async t => {
  const first = fixture(t)
  const second = fixture(t)
  const { call } = await first.open()
  const { call: other } = await second.open()
  const table = (await call('data_list', {})).tables[0].id
  const foreign = (await other('data_list', {})).tables[0].id
  assert.notEqual(table, foreign)
  await assert.rejects(other('data_describe', { table }))
  const aliases = []
  for (let i = 0; i < 9; i++) aliases.push((await call('data_filter', { table, search: '0' })).id)
  await assert.rejects(call('data_export', { table: aliases[0] }))
  await call('data_export', { table: aliases[1] })
  await first.plugin.close()
  assert(!first.plugin.available('data_list'))
  await assert.rejects(call('data_export', { table }))
})

test('schema and semantic validation reject forged keys, paths, invalid rules, and nested extra fields', async t => {
  const f = fixture(t)
  const { call } = await f.open()
  const table = (await call('data_list', {})).tables[0].id
  for (const [name, args] of [
    ['data_list', { scope: 'another' }],
    ['data_describe', { table: 'secret-0' }],
    ['data_filter', { table }],
    ['data_filter', { table, search: 'a'.repeat(513) }],
    ['data_filter', { table, filters: [{ op: 'empty', column: 0, value: '' }] }],
    ['data_filter', { table, filters: [{ op: 'gt', column: 0, value: 'not a number' }] }],
    ['data_filter', { table, filters: [{ op: 'equals', column: 2, value: 'foo', path: 'bad' }] }],
    ['data_aggregate', { table, column: 3 }],
    ['data_aggregate', { table, column: '1' }],
    ['data_sort', { table, sort: [] }],
    ['data_join', { left: table, right: table, kind: 'left', leftColumn: 0, rightColumn: 1 }],
    ['data_export', { table, path: '/tmp/unapproved.xlsx' }],
  ]) await assert.rejects(call(name, args))
  assert.deepEqual(f.results, [])
})

test('fresh permissions apply to captured tools, in-flight revocation and final delivery', async t => {
  const f = fixture(t)
  const { call } = await f.open()
  const table = (await call('data_list', {})).tables[0].id
  f.grants.delete('export')
  await assert.rejects(call('data_export', { table }))
  assert(!f.plugin.available('data_export'))
  f.grants.delete('analyze')
  await assert.rejects(call('data_aggregate', { table, column: 1 }))
  f.grants.add('analyze')
  const original = f.host.read
  f.host.read = key => {
    f.grants.delete('analyze')
    return original(key)
  }
  await assert.rejects(call('data_aggregate', { table, column: 1 }))
  assert.equal(f.results.length, 0)
  await assert.rejects(f.plugin.verifyFinal())
})

test('old source revisions, cancelled turns and raw host errors stay unavailable', async t => {
  const f = fixture(t)
  const { call } = await f.open()
  const table = (await call('data_list', {})).tables[0].id
  f.host.read = () => { throw new Error('private-host-error') }
  await assert.rejects(call('data_describe', { table }), error => !error.message.includes('private-host-error'))
  f.sources[0].expiresAt++
  await assert.rejects(f.plugin.verifyFinal())
  assert(!f.plugin.available('data_list'))
  f.control.abort()
  await assert.rejects(call('data_list', {}), { name: 'AbortError' })
})

test('bounded, untrusted group results do not truncate the local preview', async t => {
  const rows = Array.from({ length: 12 }, (_, i) => ['Group ' + i + 'x'.repeat(1000), String(i)])
  const f = fixture(t, [{ headers: ['Unsafe\ncategory', 'Count'], rows, pageNumbers: rows.map(() => 1) }])
  const { call } = await f.open()
  const table = (await call('data_list', {})).tables[0].id
  const result = await call('data_aggregate', { table, column: 1, groupBy: 0 })
  assert(result.truncated)
  assert.equal(result.summary.length, 10)
  assert(result.summary.every(item => item.group.length === 80))
  assert.equal(f.results[0].table.rows.length, 12)
  assert.equal(f.results[0].table.rows[0][0].length, rows[0][0].length)
  assert(!(await call('data_describe', { table })).headers[0].includes('\n'))
})

test('Pi discovers local sources after another capability executes and only receives the aggregate', async t => {
  const f = fixture(t)
  const sources = f.sources.splice(0)
  const declaration = { name: 'collect_fixture', label: 'Fixture', description: 'Collect', parameters: { type: 'object', properties: {} } }
  const collector = {
    id: 'test.collect',
    async entryTools() { return [declaration] },
    async open() {
      return { tools: [{ ...declaration, async execute() {
        f.sources.push(...sources)
        return { content: [{ type: 'text', text: 'Collected' }], details: undefined }
      } }] }
    },
  }
  const requests = []
  const stream = runPi({
    plugins: [collector, f.plugin], signal: globalThis.AbortSignal.timeout(8000),
    modelId: 'test', protocol: 'openai-chat', baseURL: 'https://fixture.invalid/v1',
    messages: [{ role: 'user', text: 'Collect and total the units' }], systemPrompt: '',
    async request(_, init) {
      const payload = JSON.parse(init.body)
      const n = requests.push(payload)
      const last = payload.messages.at(-1).content
      const operation = n === 1 ? ['collect_fixture', {}] : n === 2 ? ['data_list', {}]
        : n === 3 ? ['data_aggregate', { table: JSON.parse(last).tables[0].id, column: 1 }] : undefined
      const delta = operation ? { tool_calls: [{ id: 'c' + n, index: 0, type: 'function',
        function: { name: operation[0], arguments: JSON.stringify(operation[1]) } }] } : { content: '50.1' }
      const frame = { choices: [{ index: 0, delta, finish_reason: operation ? 'tool_calls' : 'stop' }] }
      return new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
    },
    containsSecret: () => false, invalidReply: () => new Error('invalid response'),
    noProgress: () => new Error('stalled'), limitReached: () => new Error('limit'),
  })
  const answer = []
  for await (const part of stream) if (typeof part === 'string') answer.push(part)
  assert.deepEqual(answer, ['50.1'])
  assert.deepEqual(requests[0].tools.map(tool => tool.function.name), ['collect_fixture'])
  assert.deepEqual(requests[1].tools.map(tool => tool.function.name), ['collect_fixture', 'data_list'])
  assert.equal(requests[2].tools.length, 8)
  assert.equal(JSON.parse(requests[3].messages.at(-1).content).summary[0].sum, '50.1')
  assert.doesNotMatch(JSON.stringify(requests), /private-|secret-/)
})

test('expiry and revocation at progress or read time block even captured tool references', async t => {
  const f = fixture(t)
  const { call, tools } = await f.open()
  const table = (await call('data_list', {})).tables[0].id
  const controller = new AbortController()
  const read = f.host.read
  f.host.read = key => {
    controller.abort()
    return read(key)
  }
  await assert.rejects(tools.find(tool => tool.name === 'data_export').execute('export', { table }, controller.signal), { name: 'AbortError' })
  assert.equal(f.results.length, 0)
  f.host.progress = () => f.grants.delete('read')
  await assert.rejects(call('data_describe', { table }))
  assert.equal(f.reads.length, 1)
  f.grants.add('read')
  f.sources[0].expiresAt = Date.now() - 1
  await assert.rejects(f.plugin.beforeRequest())
  const unavailable = fixture(t)
  unavailable.host.sources = () => { throw new Error('private host failure') }
  assert(!unavailable.plugin.available('data_list'))
  await assert.rejects(unavailable.plugin.verifyFinal(), error => !error.message.includes('private'))
})
