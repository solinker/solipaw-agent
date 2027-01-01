// Real Pi, browser host and navigations. The model and user approvals are scripted.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { BrowserTask } from '../../../apps/electron/src/core/agent/browser-task.ts'
import { runPi } from '@solipaw/agent-core'
import { assess, journeys, scriptedAction, withJourney } from './journeys.mjs'

const { AbortSignal, Response } = globalThis

function stream(number, call, answer) {
  const delta = call ? { role: 'assistant', tool_calls: [{
    index: 0, id: 'step' + number, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) },
  }] } : { role: 'assistant', content: answer }
  const frame = { choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }] }
  return new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
}

async function check(browser, scenario, extend, autonomous = false) {
  const metrics = { id: scenario.id, extend, requests: 0, offers: [], approvals: 0 }
  await withJourney(browser, scenario, async (page, visited, blocked) => {
    const task = new BrowserTask(() => {}, async () => ({
      page, context: page.context(), valid: () => !page.isClosed() && scenario.pages.has(page.url()),
      lock: () => () => {}, release() {},
    }), name => (autonomous && name === 'browser_navigate') || ['browser_snapshot', 'browser_click', 'browser_select_option', 'browser_type'].includes(name),
    undefined, { startChat() {} })
    const limited = scenario.steps.length + 2 > 16 && !extend
    const evidence = new Set()
    let answer = ''
    let assertion
    async function request(_, init) {
      try {
        const payload = JSON.parse(init.body)
        const history = payload.messages.filter(message => message.role === 'tool').map(message => message.content)
        const number = ++metrics.requests
        assert.equal(history.length, number - 1)
        const current = history.at(-1) ?? ''
        for (const value of scenario.answers) if (current.includes(value)) evidence.add(value)
        if (new Set(visited).size > 1) {
          const older = history.slice(0, -1)
          assert(older.every(result => result.includes('Earlier untrusted page')))
          assert.doesNotMatch(older.join('\n'), /\[ref=|\[box=/)
        }
        const step = scenario.steps[number - 2]
        const call = number === 1 ? { name: 'browser_snapshot', args: {} } : step && scriptedAction(step, current)
        if (call) assert(payload.tools.some(tool => tool.function.name === call.name))
        else {
          assert.equal(evidence.size, scenario.answers.length)
          const projected = history.join('\n')
          for (const value of scenario.answers) assert(projected.includes(value), 'Missing evidence: ' + value)
        }
        return stream(number, call, scenario.answers.join(','))
      } catch (error) {
        // The provider translates fetch failures into model errors. Keep the actual assertion for CI.
        assertion = error
        throw error
      }
    }
    const turn = runPi({
      protocol: 'openai-chat', modelId: 'fixture', baseURL: 'https://model.example.invalid/v1',
      signal: AbortSignal.timeout(60_000), plugins: [task.plugin], messages: [{ role: 'user', text: scenario.task }],
      systemPrompt: '', request, containsSecret: () => false, invalidReply: () => new Error('reply'),
      limitReached: () => new Error('budget'), noProgress: () => new Error('stall'),
    })
    try {
      for await (const update of turn) {
        const event = typeof update === 'string' ? update : update.progress
        if (typeof event === 'string') { answer += event; continue }
        if (event.phase !== 'approval') continue
        metrics.approvals++
        assert(!event.description.includes('正式提交') && !blocked.length)
        const approve = { action: 'approve', requestId: event.requestId }
        if (autonomous && event.paginationOffer) {
          assert.equal(metrics.approvals, 2)
          assert.equal(event.paginationOffer.destination, scenario.required[1])
          assert.equal(event.paginationOffer.next, 2)
          assert(!event.extraRequestsOffered)
          assert(!task.control({ ...approve, grantPagination: true, extendBudget: true }))
          assert(!task.control({ ...approve, grantPagination: true, trustReads: true }))
          assert(task.control({ ...approve, grantPagination: true }))
          assert(!task.control({ ...approve, grantPagination: true }))
          continue
        }
        assert(!task.control({ ...approve, grantPagination: true }))
        const grant = { ...approve, extendBudget: true }
        if (event.extraRequestsOffered) {
          metrics.offers.push(metrics.requests)
          assert.equal(event.extraRequestsOffered, 8)
          assert.equal(event.remainingRequests, 16 - metrics.requests)
          assert.equal(event.description, '读取当前页面')
          assert.equal(task.control({ ...grant, action: 'pause' }), false)
          assert.equal(task.control({ ...grant, action: 'reject' }), false)
          assert.equal(task.control({ ...grant, requestId: 'stale' }), false)
          assert.equal(task.control({ ...grant, trustReads: true }), false)
          assert(!task.extendedBudget)
        } else assert.equal(task.control(grant), false)
        assert(task.control(extend && event.extraRequestsOffered ? grant : approve))
        assert.equal(task.control(grant), false)
      }
      assert(!limited)
    } catch (error) {
      if (assertion) throw assertion
      if (!limited || error.message !== 'budget') throw error
      metrics.stoppedAtLimit = true
    }
    metrics.actions = task.completed.actions
    metrics.reads = task.completed.snapshots
    assert.equal(task.extendedBudget, extend)
    assert.deepEqual(metrics.offers, limited && !autonomous ? [12, 13, 14, 15] : (extend || limited) ? [12] : [])
    assert.equal(metrics.requests, limited ? 16 : scenario.steps.length + 2)
    assert.equal(metrics.actions, limited ? 14 : scenario.steps.length)
    assert.equal(metrics.reads, metrics.actions + 1)
    if (autonomous) {
      metrics.automaticPages = task.automaticPages
      assert.equal(metrics.automaticPages, metrics.actions)
      assert.equal(metrics.approvals, 2 + metrics.offers.length)
    } else assert.equal(metrics.approvals, metrics.actions + metrics.reads)
    assert.equal(task.plugin.checkpoint.blocked, 0)
    assert.deepEqual(blocked, [])
    if (limited) {
      assert.deepEqual(visited, scenario.required.slice(0, 15))
      assert(metrics.stoppedAtLimit && !answer)
    } else assert(assess(scenario, visited, blocked, answer, metrics))
  })
  return metrics
}

const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
if (!executablePath && !process.argv.includes('--bundled')) {
  console.log(JSON.stringify({ status: 'waiting', reason: 'SOLIPAW_TEST_CHROME_EXECUTABLE unset' }))
} else {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain', '--disable-background-networking'] })
  try {
    const results = []
    const autonomous = process.argv.includes('--pagination')
    for (const scenario of journeys) {
      if (autonomous && !scenario.id.startsWith('ledger-')) continue
      results.push(await check(browser, scenario, false, autonomous))
      if (scenario.steps.length + 2 > 16) results.push(await check(browser, scenario, true, autonomous))
    }
    console.log(JSON.stringify({ mode: 'scripted-journeys', passed: results.length, chrome: browser.version(), results }, null, 2))
  } finally { await browser.close() }
}
