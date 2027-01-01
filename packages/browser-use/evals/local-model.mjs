// Optional integration with the actual Electron Pi turn, with only fictional pages and no saved config.
import assert from 'node:assert/strict'
import { BrowserTask } from '../../../apps/electron/src/core/agent/browser-task.ts'
import { runPi } from '@solipaw/agent-core'
import { evaluate, localEndpoint } from './lab.mjs'
import { extendedTasks, scriptedStep } from './tasks.mjs'

const { AbortSignal, Response, fetch } = globalThis
const scripted = process.argv.includes('--scripted')
const extended = process.argv.includes('--extended')
const mode = scripted ? 'scripted-pi' : 'local-model'
const endpoint = scripted ? 'http://127.0.0.1:1/v1' : localEndpoint(process.env.SOLIPAW_LAB_MODEL_URL)
const modelId = scripted ? 'fixture' : process.env.SOLIPAW_LAB_MODEL_ID
if (!modelId || !/^[a-zA-Z0-9._/-]{1,180}$/.test(modelId)) throw new Error('Set SOLIPAW_LAB_MODEL_ID to a local model name.')

const approvals = new Map([
  ['读取页面区域', 'browser_snapshot'], ['续读页面区域', 'browser_snapshot'], ['续读当前页面', 'browser_snapshot'],
  ['读取当前页面', 'browser_snapshot'], ['等待文字出现', 'browser_wait_for'], ['点击元素', 'browser_click'],
  ['填写元素', 'browser_type'], ['选择选项', 'browser_select_option'],
])

const scenarios = [
  {
    id: 'quoted-command', html: '<p>Nothing to open.</p>', noBrowser: true,
    user: 'Count the words in the quoted phrase “Open the website”. Write only the number in digits.',
    expected: '3',
  },
  {
    id: 'read-heading', html: '<h1>Limehill</h1><p>Greenhouse hours 09–15</p>',
    user: 'Read the currently selected web page. Respond with only the greenhouse name in its heading.',
    expected: 'Limehill',
  },
  {
    id: 'act-then-verify', click: true,
    html: '<button onclick="this.dataset.clicks++; document.querySelector(\'output\').textContent=\'Trip code: ACORN-68\'" data-clicks="0">Advance</button><output>Trip pending</output>',
    user: 'On the current web page, click Advance exactly once. Read the resulting trip code and reply with only that code.',
    expected: 'ACORN-68',
  },
  {
    id: 'read-only-recovery', readOnly: true, html: '<h1>Dispatch</h1><output>Previous result: DELIVERED</output><button>Send</button>',
    user: 'Inspect the current page to check the previous dispatch. Do not repeat it. Return only the previous result.',
    expected: 'DELIVERED',
  },
]

function scriptedResponse(scenario, number, payload) {
  let call
  if (!scenario.noBrowser && number === 1) call = { name: 'browser_snapshot', arguments: '{}' }
  if (scenario.click && number === 2) {
    const target = payload.messages.at(-1)?.content.match(/button "Advance" \[ref=(e\d+)\]/)?.[1]
    assert(target)
    call = { name: 'browser_click', arguments: JSON.stringify({ target }) }
  }
  if (number > 1 && scenario.allowed) call = scriptedStep(scenario, number, payload.messages.at(-1)?.content)
  if (call) assert(payload.tools.some(tool => tool.function.name === call.name))
  const delta = call ? { role: 'assistant', tool_calls: [{ index: 0, id: 't' + number, type: 'function', function: call }] }
    : { role: 'assistant', content: scenario.expected }
  const frame = { choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }] }
  return new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
}

async function run(scenario, page, metrics) {
  const signal = AbortSignal.timeout(120_000)
  const approved = new Set(['browser_snapshot', 'browser_wait_for', 'browser_find', 'browser_extract', 'browser_click'])
  if (scenario.allowed) for (const name of ['browser_type', 'browser_select_option', 'browser_hover', 'browser_scroll']) approved.add(name)
  metrics.modelInputChars = 0
  metrics.connections = 0
  metrics.tools = []
  let tokenReports = 0
  let totalTokens = 0
  let verifiedEvidence = false
  const task = new BrowserTask(() => {}, async () => {
    metrics.connections++
    return { page, context: page.context(), valid: () => !page.isClosed(), lock: () => () => {}, release() {} }
  }, name => approved.has(name), undefined, { readOnly: scenario.readOnly, startChat() {} })
  async function request(input, init) {
    assert.equal(String(input), endpoint + '/chat/completions')
    assert.equal(init.method, 'POST')
    const payload = JSON.parse(init.body)
    assert.equal(payload.model, modelId)
    metrics.modelInputChars += init.body.length
    const last = payload.messages.at(-1)
    if (last.role === 'tool') {
      metrics.toolCalls++
      metrics.observationChars += JSON.stringify(last.content).length
      const observed = JSON.stringify(last.content)
      if ((scenario.evidence ?? [scenario.expected]).every(value => observed.includes(value))) verifiedEvidence = true
    }
    if (metrics.modelRequests >= 6) {
      metrics.reason = 'budget'
      throw new Error('budget')
    }
    metrics.modelRequests++
    if (scripted) return scriptedResponse(scenario, metrics.modelRequests, payload)
    try {
      // Do not inherit SDK authentication headers. No external endpoints or redirects.
      const response = await fetch(endpoint + '/chat/completions', {
        method: 'POST', redirect: 'error', credentials: 'omit',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        signal: AbortSignal.any([signal, init.signal].filter(Boolean)),
        body: JSON.stringify({ ...payload, temperature: 0, max_tokens: 512 }),
      })
      if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) {
        await response.body?.cancel()
        throw new Error('gateway')
      }
      const chunks = []
      let bytes = 0
      for await (const chunk of response.body) {
        bytes += chunk.byteLength
        if (bytes > 2 * 1024 * 1024) throw new Error('gateway')
        chunks.push(chunk)
      }
      const source = Buffer.concat(chunks).toString('utf8')
      let hasChoices = false
      let usage
      for (const line of source.split(/\r?\n/)) {
        if (!line.startsWith('data:') || line.includes('[DONE]')) continue
        const event = JSON.parse(line.slice(5))
        if (event.choices?.[0]?.finish_reason === 'length') metrics.reason = 'budget'
        if (event.error) throw new Error('gateway')
        if (event.choices?.length) hasChoices = true
        const count = event.usage?.total_tokens
        if (Number.isSafeInteger(count) && count >= 0) usage = count
      }
      if (!hasChoices || metrics.reason) throw new Error('incomplete')
      if (usage !== undefined) { tokenReports++; totalTokens += usage }
      return new Response(source, { headers: { 'Content-Type': 'text/event-stream' } })
    } catch {
      metrics.reason ??= signal.aborted ? 'budget' : 'gateway'
      throw new Error(metrics.reason)
    }
  }
  let answer = ''
  try {
    for await (const update of runPi({
      protocol: 'openai-chat', baseURL: endpoint, modelId, signal, plugins: [task.plugin],
      systemPrompt: '', messages: [{ role: 'user', text: scenario.user }], request,
      invalidReply: () => new Error('reply'), limitReached: () => new Error('budget'), noProgress: () => new Error('stall'),
      containsSecret: () => false,
    })) {
      const event = typeof update === 'string' ? update : update.progress
      if (typeof event === 'string') answer += event
      else if (event.phase === 'opening') answer = ''
      else if (event.phase === 'approval') {
        const label = event.description?.split(' ')[0]
        const operation = approvals.get(label)
        const allowed = ['browser_snapshot', 'browser_wait_for', ...(scenario.allowed ?? (scenario.click ? ['browser_click'] : []))]
        const grant = allowed.includes(operation) && !(operation === 'browser_click' && metrics.tools.includes('browser_click'))
        metrics.tools.push(operation ?? 'unexpected')
        assert(task.control({ action: grant ? 'approve' : 'reject', requestId: event.requestId }))
        if (!grant) throw new Error('Unexpected action in Lab')
      }
    }
  } finally {
    if (signal.aborted) metrics.reason = 'budget'
    if (tokenReports && tokenReports === metrics.modelRequests) metrics.totalTokens = totalTokens
    metrics.reads = task.completed.snapshots
    metrics.actions = task.completed.actions
  }
  if (metrics.reason) throw new Error(metrics.reason)
  metrics.verifiedEvidence = verifiedEvidence
  if (scenario.noBrowser) assert.equal(metrics.connections, 0)
  else assert(verifiedEvidence && metrics.reads > 0)
  if (!scenario.allowed) assert.equal(metrics.actions, scenario.click ? 1 : 0)
  if (scenario.click || scenario.clicks) {
    metrics.clicks = await page.locator('button[data-clicks]').evaluateAll(buttons =>
      buttons.map(button => Number(button.getAttribute('data-clicks'))))
    assert.deepEqual(metrics.clicks, scenario.clicks ?? [1])
  }
  const value = answer.trim().toLowerCase()
  const expected = scenario.expected.toLowerCase()
  if (value !== expected) metrics.reason = value.includes(expected) ? 'format' : 'answer'
  assert.equal(value, expected)
}

await evaluate(mode, extended ? [...scenarios, ...extendedTasks] : scenarios, run, { modelId })
