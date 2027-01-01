// The Pi driver, tool validation and dispatch are real. Only the provider's SSE is scripted.
import test from 'node:test'
import assert from 'node:assert/strict'
import { runPi } from '../dist/index.js'

const { Response, AbortController } = globalThis
const tool = name => ({
  name, label: name, description: name, parameters: { type: 'object', properties: {}, additionalProperties: false },
})

function device(id, log, options = {}) {
  const entry = tool(id + '_read')
  return {
    id, entryInstructions: 'offer ' + id,
    async entryTools() { return [entry] },
    async open(_signal, publish) {
      log.push('open ' + id)
      publish({ id })
      if (options.fail) throw new Error('open failed')
      const tools = [entry, tool(options.extra ?? id + '_act')].map(declaration => ({
        ...declaration,
        async execute() {
          log.push(declaration.name)
          options.executed?.()
          return { content: [{ type: 'text', text: 'result of ' + declaration.name }], details: undefined }
        },
      }))
      return { tools, instructions: 'using ' + id }
    },
    async verifyFinal() { log.push('verify ' + id) },
    async close() { log.push('close ' + id) },
  }
}

function scenario(plugins, script, controller = new AbortController(), policy) {
  const requests = []
  const output = []
  const turn = runPi({
    plugins, policy, signal: controller.signal, modelId: 'mock', protocol: 'openai-chat',
    messages: [{ role: 'user', text: 'check the fixture' }], systemPrompt: 'base', baseURL: 'https://fixture.invalid/v1',
    async request(_, init) {
      requests.push(JSON.parse(init.body))
      const reply = script[requests.length - 1]
      const delta = typeof reply === 'string' ? { content: reply } : {
        tool_calls: reply.map((call, index) => ({ id: 'c' + requests.length + '-' + index, index,
          type: 'function', function: { name: typeof call === 'string' ? call : call.name, arguments: JSON.stringify(call.args ?? {}) } })),
      }
      const frame = { choices: [{ index: 0, delta, finish_reason: delta.content ? 'stop' : 'tool_calls' }] }
      return new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      })
    },
    containsSecret: () => false, invalidReply: () => new Error('invalid reply'),
    limitReached: () => new Error('limit'), noProgress: () => new Error('stalled'),
  })
  const read = async () => {
    for await (const part of turn) output.push(part)
  }
  return { requests, output, read, turn }
}

const names = request => request.tools?.map(item => item.function.name) ?? []
const prompt = request => request.messages.filter(item => item.role === 'system').map(item => item.content).join('\n')

test('two capabilities activate independently in a single turn and keep their tools, instructions and verification', async () => {
  const log = []
  const run = scenario([device('alpha', log), device('beta', log)], [
    ['alpha_read', 'beta_read'], ['beta_read'], ['alpha_act'], 'complete',
  ])
  await run.read()
  assert.deepEqual(run.requests.map(names), [
    ['alpha_read', 'beta_read'],
    ['alpha_read', 'alpha_act', 'beta_read'],
    ['alpha_read', 'alpha_act', 'beta_read', 'beta_act'],
    ['alpha_read', 'alpha_act', 'beta_read', 'beta_act'],
  ])
  assert.deepEqual(run.requests.map(prompt), [
    'base\n\noffer alpha\n\noffer beta', 'base\n\nusing alpha\n\noffer beta',
    'base\n\nusing alpha\n\nusing beta', 'base\n\nusing alpha\n\nusing beta',
  ])
  assert.deepEqual(log, ['open alpha', 'alpha_read', 'open beta', 'beta_read', 'alpha_act',
    'verify alpha', 'verify beta', 'close alpha', 'close beta'])
  assert.deepEqual(run.output, [{ id: 'alpha' }, { id: 'beta' }, 'complete'])
})

test('ordinary chat acquires no resources, including with no installed capabilities', async () => {
  const log = []
  for (const plugins of [undefined, [], [device('alpha', log)]]) {
    const run = scenario(plugins, ['hello'])
    await run.read()
    assert.deepEqual(run.output, ['hello'])
  }
  assert.deepEqual(log, ['close alpha'])
})

test('duplicate plugin and tool names fail closed, even when the additional name only appears on activation', async () => {
  const log = []
  const alpha = device('alpha', log)
  const beta = device('beta', log)
  const duplicate = scenario([alpha, alpha], [])
  await assert.rejects(duplicate.read(), /plugin id/)
  assert.deepEqual(log, ['close alpha'])
  const collision = scenario([alpha, { ...beta, entryTools: alpha.entryTools }], [])
  await assert.rejects(collision.read(), /tool name/)
  assert.equal(collision.requests.length, 0)
  const late = scenario([device('alpha', log, { extra: 'beta_read' }), beta], [['alpha_read']])
  await assert.rejects(late.read(), /tool name/)
  assert.deepEqual(log.slice(-3), ['open alpha', 'close alpha', 'close beta'])
})

test('hidden and revoked tools cannot be called even if the model guesses their names', async () => {
  const log = []
  let enabled = true
  const alpha = { ...device('alpha', log), available: () => enabled, async beforeTool() { enabled = false; return true } }
  const run = scenario([alpha, { ...device('beta', log), available: () => false }], [
    ['beta_read'], ['alpha_read'], 'stopped',
  ])
  await run.read()
  assert.deepEqual(run.requests.map(names), [['alpha_read'], ['alpha_read'], []])
  assert.doesNotMatch(prompt(run.requests[0]), /beta/)
  assert.deepEqual(log, ['open alpha', 'verify alpha', 'close alpha', 'close beta'])
})

test('a failed second activation closes every plugin without masking the original failure', async () => {
  const log = []
  const alpha = { ...device('alpha', log), async close() { log.push('close alpha'); throw new Error('close failed') } }
  const run = scenario([alpha, device('beta', log, { fail: true })], [['alpha_read'], ['beta_read']])
  await assert.rejects(run.read(), /open failed/)
  assert.deepEqual(log, ['open alpha', 'alpha_read', 'open beta', 'close alpha', 'close beta'])
})

test('cancellation never replays dispatched actions and closes unused and activated plugins', async () => {
  const log = []
  const controller = new AbortController()
  const run = scenario([device('alpha', log, { executed: () => controller.abort() }), device('beta', log)],
    [['alpha_read'], ['alpha_read']], controller)
  await assert.rejects(run.read(), { name: 'AbortError' })
  assert.deepEqual(log, ['open alpha', 'alpha_read', 'close alpha', 'close beta'])
  assert.equal(run.requests.length, 1)
})

test('a mandatory verifier blocks unobserved output even without activation', async () => {
  const log = []
  const guard = { ...device('alpha', log), requiresVerification: true, async verifyFinal() { throw new Error('unverified') } }
  const run = scenario([guard], ['claim'])
  await assert.rejects(run.read(), /unverified/)
  assert.deepEqual(run.output, [])
  assert.deepEqual(log, ['close alpha'])
})

test('the entry schema validates model arguments before activation and is replaced after activation', async () => {
  const log = []
  const alpha = device('alpha', log)
  const entry = {
    ...tool('alpha_read'),
    prepareArguments() { throw new Error('Entry hooks must not run') },
    parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'], additionalProperties: false },
  }
  const plugin = { ...alpha, async entryTools() { return [entry] } }
  const run = scenario([plugin], [['alpha_read'], [{ name: 'alpha_read', args: { key: 'ok' } }], ['alpha_read'], 'done'])
  await run.read()
  const schemas = run.requests.map(request => request.tools[0].function.parameters)
  assert.deepEqual(schemas[0].required, ['key'])
  assert.deepEqual(schemas[1].required, ['key'])
  assert.deepEqual(schemas[2].properties, {})
  assert.deepEqual(log, ['open alpha', 'alpha_read', 'alpha_read', 'verify alpha', 'close alpha'])
})

test('a disconnected consumer cancels activation and drains resources before returning', async () => {
  const log = []
  const plugin = {
    ...device('alpha', log),
    async open(signal, publish) {
      publish({ waiting: true })
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      log.push('aborted')
      signal.throwIfAborted()
    },
  }
  const run = scenario([plugin], [['alpha_read']])
  for await (const event of run.turn) {
    assert.deepEqual(event, { waiting: true })
    break
  }
  assert.deepEqual(log, ['aborted', 'close alpha'])
})

test('host policy limits declarations, activation and dispatch even if the plugin allows everything', async () => {
  const log = []
  let granted = true
  const run = scenario([device('alpha', log), device('beta', log)], [['alpha_read'], 'done'], undefined, {
    allowed: (id, name) => granted && id === 'alpha' && name === 'alpha_read',
    opening(id) { log.push('acquire ' + id) },
  })
  await run.read()
  assert.deepEqual(run.requests.map(names), [['alpha_read'], ['alpha_read']])
  assert(!prompt(run.requests[0]).includes('beta'))
  assert.deepEqual(log, ['acquire alpha', 'open alpha', 'alpha_read', 'verify alpha', 'close alpha', 'close beta'])
  log.length = 0
  const revoked = scenario([{
    ...device('alpha', log),
    async beforeTool() { granted = false; return true },
  }], [['alpha_read'], 'done'], undefined, { allowed: () => granted })
  await revoked.read()
  assert.deepEqual(revoked.requests.map(names), [['alpha_read'], []])
  assert(!log.includes('alpha_read'))
})
