import assert from 'node:assert/strict'
import test from 'node:test'
import { browserBudget, compactBrowserContext } from '../dist/context/state.js'

const goal = { role: 'user', content: 'Compare three visible headings.' }
const system = { role: 'system', toolsAdded: [{ name: 'browser_snapshot' }] }
const call = id => ({
  role: 'assistant', content: [{ type: 'toolCall', id, name: 'browser_snapshot', arguments: {}, thoughtSignature: 'signed' }],
})
const result = (id, text, name = 'browser_snapshot') => ({
  role: 'toolResult', toolCallId: id, toolName: name,
  content: [{ type: 'text', text }], isError: false,
})
const image = { type: 'image', mimeType: 'image/png', data: 'sensitive-image'.repeat(100) }

test('context compaction keeps current evidence, tools, original goals, signed calls and call/result pairing', () => {
  const earlier = result('past', 'older page [ref=e3]\n'.repeat(500))
  const current = result('now', '- heading "Current" [ref=e22]')
  const messages = [system, goal, call('past'), earlier, call('now'), current, result('query', '1 hit', 'browser_find')]
  const preserved = globalThis.structuredClone(messages)
  const reduced = compactBrowserContext(messages, 1200)
  assert.deepEqual(messages, preserved)
  assert.equal(reduced.length, messages.length)
  assert.deepEqual(reduced[2], messages[2])
  assert.equal(reduced[3].toolCallId, 'past')
  assert.deepEqual(reduced.slice(4), messages.slice(4))
  assert.equal(reduced[1], goal)
  assert.equal(reduced[0], system)
  assert(JSON.stringify(reduced).length < 1200)
  assert.doesNotMatch(JSON.stringify(reduced), /older page|ref=e3/)
  assert.deepEqual(compactBrowserContext(reduced, 1200), reduced)
})

test('older browser pixels are pruned independently of budget, with non-browser media and latest image retained', () => {
  const old = result('old', 'first', 'browser_screenshot')
  const current = result('current', 'next', 'browser_screenshot')
  const other = result('independent', 'unrelated', 'another_tool')
  for (const row of [old, current, other]) row.content.push(image)
  const messages = [goal, old, other, current]
  const reduced = compactBrowserContext(messages, Infinity)
  assert.deepEqual(reduced[3], current)
  assert.deepEqual(reduced[2], other)
  assert.doesNotMatch(JSON.stringify(reduced[1]), /sensitive-image/)
  assert.match(JSON.stringify(reduced[1]), /image omitted/)
  assert.equal(old.content[1], image)
})

test('latest observation survives a failed call and a tiny budget; plain messages pass through', () => {
  const latest = result('new', 'CHECKED'.repeat(500))
  const failure = { ...result('last', 'New refs required', 'browser_click'), isError: true }
  const untouched = [goal, call('new'), latest, call('last'), failure]
  assert.deepEqual(compactBrowserContext(untouched, 1), untouched)
  assert.deepEqual(compactBrowserContext([goal, system], 0), [goal, system])
})

test('the host can evict even the final image on takeover without erasing the accompanying text or call ID', () => {
  const last = result('last', 'Visual metadata', 'browser_screenshot')
  last.content.push(image)
  for (const budget of [Infinity, 0, 32_000]) {
    const reduced = compactBrowserContext([goal, last], budget, false)
    assert.doesNotMatch(JSON.stringify(reduced), /sensitive-image/)
    assert.equal(reduced[1].toolCallId, 'last')
    assert.equal(reduced[1].content[0].text, 'Visual metadata')
  }
  assert.equal(last.content[1], image)
  assert.doesNotMatch(JSON.stringify(compactBrowserContext([{ ...last, isError: true }], Infinity)), /sensitive-image/)
})

test('budget reserves output and protocol headroom and tightens before the last requests', () => {
  assert.equal(browserBudget(128_000, 8192, 14), 95_846)
  assert(browserBudget(16_384, 2048, 16) > browserBudget(16_384, 4096, 16))
  assert(browserBudget(16_384, 2048, 4) > browserBudget(16_384, 2048, 2))
  assert(browserBudget(16_384, 2048, 2) > browserBudget(16_384, 2048, 1))
  assert(browserBudget(1_000_000, 4096, 8) < 128_000)
  assert.equal(browserBudget(4096, 8192, 1), 0)
  assert.equal(browserBudget(4096, 4096, 0), 0)
  assert.equal(browserBudget(NaN, 4096, 8), 0)
  assert.equal(browserBudget(4096, Infinity, -1), 0)
})
