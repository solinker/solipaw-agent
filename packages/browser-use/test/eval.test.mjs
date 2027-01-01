import assert from 'node:assert/strict'
import test from 'node:test'
import { localEndpoint, summary } from '../evals/lab.mjs'

test('Lab accepts only explicit loopback Chat Completions model roots', () => {
  const local = 'http://127.0.0.1:11434/v1'
  assert.equal(localEndpoint(local), local)
  for (const address of [undefined, 'https://example.invalid/v1', 'http://127.0.0.1:0/v1', 'http://user@127.0.0.1:123/v1',
    'http://127.0.0.1:1@other.invalid/v1', local + '#a', local + '?secret', local + '/other', local + '\n'])
    assert.throws(() => localEndpoint(address))
})

test('Lab reports coverage separately and excludes waiting gateways and budgets from scores', () => {
  const waiting = [{ status: 'waiting', reason: 'budget' }, { status: 'waiting', reason: 'gateway' }]
  assert.equal(summary('test', waiting).successRate, null)
  const result = summary('test', [...waiting, { status: 'passed' }, { status: 'failed' }])
  assert.equal(result.successRate, 0.5)
  assert.equal(result.coverage, 0.5)
  assert.equal(result.waiting, 2)
  assert.equal(result.status, 'failed')
})
