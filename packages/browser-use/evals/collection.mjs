// Isolated real pages and Pi execution. Only model responses and the two user decisions are scripted.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { runPi } from '@solipaw/agent-core'
import { BrowserTask } from '../../../apps/electron/src/core/agent/browser-task.ts'
import { TableCollection } from '../../../apps/electron/src/core/agent/table-collection.ts'
import { withJourney } from './journeys.mjs'

const { AbortSignal, Response } = globalThis
const url = n => 'https://books.example.invalid/ledger/' + n
const headings = ['Book', 'Units', 'Zone']
function records(n) {
  return Array.from({ length: 20 }, (_, i) => i === 0 ? ['Common', '0', ''] :
    ['Volume-' + n + '-' + i, String(n * i), i % 2 ? 'West' : 'East'])
}
function ledger(n) {
  const header = '<tr><th>' + headings.join('</th><th>') + '</th></tr>'
  const body = records(n).map(row => '<tr><td>' + row.join('</td><td>') + '</td></tr>').join('')
  return '<table>' + header + body + '</table>' + (n === 100 ? '' : '<a href="' + url(n + 1) + '">Continue</a>')
}
const fixture = {
  pages: new Map(Array.from({ length: 100 }, (_, i) => [url(i + 1), ledger(i + 1)])),
  required: [url(1)],
}
const browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--disable-background-networking'] })
try {
  await withJourney(browser, fixture, async (page, visited, blocked) => {
    let table
    const collection = new TableCollection(value => { table = value })
    const task = new BrowserTask(() => {}, async () => ({
      page, context: page.context(), valid: () => !page.isClosed(), lock: () => () => {}, release() {},
    }), () => true, undefined, { startChat() {}, collection })
    const requests = []
    let failure
    const request = async (_, init) => {
      try {
        const payload = JSON.parse(init.body)
        const n = requests.push(payload)
        assert(n <= 3)
        const content = payload.messages.at(-1).content
        if (n === 2) assert(payload.tools.some(tool => tool.function.name === 'browser_collect'))
        if (n === 3) {
          assert.equal(JSON.parse(content).rows, 2000)
          assert.equal(JSON.parse(content).status, 'complete')
          assert(!payload.tools?.some(tool => tool.function.name.startsWith('browser_')))
          assert(!JSON.stringify(payload).includes('Volume-100-'))
        }
        const call = n === 1 ? { name: 'browser_snapshot', arguments: '{}' } : n === 2 ? {
          name: 'browser_collect', arguments: JSON.stringify({ pages: 100, next: content.match(/link "Continue" \[ref=(\w+)\]/)[1] }),
        } : undefined
        const delta = call ? { tool_calls: [{ id: 'turn-' + n, index: 0, type: 'function', function: call }] } : { content: 'Done' }
        const frame = { choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }] }
        return new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
      } catch (error) { failure = error; throw error }
    }
    let approvals = 0
    let answer = ''
    const progress = new Set()
    try {
      for await (const part of runPi({
        protocol: 'openai-chat', modelId: 'fixture', baseURL: 'https://model.example.invalid/v1', plugins: [task.plugin],
        messages: [{ role: 'user', text: 'Collect the first 100 pages of this catalog as a local spreadsheet.' }],
        signal: AbortSignal.timeout(280_000), systemPrompt: '', request, containsSecret: () => false,
        invalidReply: () => new Error('reply'), limitReached: () => new Error('budget'), noProgress: () => new Error('stalled'),
      })) {
        if (typeof part === 'string') { answer += part; continue }
        const event = part.progress
        if (event.collection) progress.add(event.collection.pages)
        if (event.phase !== 'approval') continue
        const approve = { action: 'approve', requestId: event.requestId }
        if (++approvals === 1) {
          assert(!task.control({ ...approve, grantCollection: true }))
          assert(task.control(approve))
        } else {
          assert.equal(approvals, 2)
          assert.equal(event.collectionOffer?.pages, 100)
          assert.equal(event.collectionOffer.destination, url(2))
          assert(!task.control(approve))
          assert(!task.control({ ...approve, grantCollection: true, extendBudget: true }))
          assert(task.control({ ...approve, grantCollection: true }))
          assert(!task.control({ ...approve, grantCollection: true }))
        }
      }
    } catch (error) { throw failure ?? error }
    assert.equal(answer, 'Done')
    assert.equal(approvals, 2)
    assert.equal(requests.length, 3)
    assert.deepEqual(visited, Array.from(fixture.pages.keys()))
    assert.deepEqual(blocked, [])
    assert.deepEqual(table.snapshot().headers, headings)
    assert.deepEqual(table.snapshot().rows, Array.from({ length: 100 }, (_, i) => records(i + 1)).flat())
    assert.equal(table.snapshot(true).rows.length, 1901)
    assert.equal(progress.size, 101)
    console.log(JSON.stringify({ mode: 'scripted-collection', ...collection.stats, approvals, requests: requests.length,
      modelInputChars: requests.reduce((n, r) => n + JSON.stringify(r).length, 0), chrome: browser.version() }))
  })
} finally { await browser.close() }
