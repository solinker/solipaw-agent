import assert from 'node:assert/strict'
import test from 'node:test'
import { apply, inject } from './index.js'

// Never consume a real desktop authorization when the unit suite runs.
delete process.env.SOLIPAW_SESSION

const commands = []
apply({ commands: { register: command => commands.push(command) } })
const [command] = commands
const run = rawInput => command.handler({ rawInput })

test('registers one opt-in human command and does not request input logging', () => {
  assert.deepEqual(inject, ['commands', 'tools'])
  assert.equal(commands.length, 1)
  assert.equal(command.name, 'solipaw')
  assert.equal(command.recordInput, false)
  assert(!command.input.attachments)
  assert.match(run('').text, /setup/)
  assert.match(run(' setup').text, /跳过登录/)
  assert.match(run(' model').text, /Chat Completions/)
  assert.match(run(' agent').text, /暂停并接管/)
  assert.match(run(' 409').text, /租约/)
  for (const action of ['', 'help', 'model', 'setup', 'agent', '409']) assert.doesNotMatch(run(action).text, /https?:\/\//)
  assert.match(run(' download').text, /https:\/\/solipaw\.com\/#download/)
})

test('checks only the supplied address format', () => {
  for (const url of ['https://service.example/v1', 'http://localhost:1234/v1/', 'http://[::1]:8080', 'http://127.0.0.2:8080']) {
    assert.equal(run(' check ' + url).kind, 'success')
  }
  for (const url of ['http://localhost.example/v1', 'http://192.0.2.10', 'file:///tmp', 'https://', 'https://example.com/#frag', 'https://example.com/v1/chat/completions', 'https://example.com/models/']) {
    assert.equal(run(' check ' + url).kind, 'error')
  }
})

test('bad input, URLs and credentials are never echoed into command results', () => {
  for (const value of ['bad fake-secret', 'check https://a:fake-secret@example.com/v1', 'check https://example.com/?key=fake-secret', 'check https://example.com/v1/fake-secret', 'check https://example.com/\nfake-secret']) {
    assert.doesNotMatch(JSON.stringify(run(' ' + value)), /fake-secret/)
  }
})

test('without a session the adapter exposes no browser access', async () => {
  assert.equal(run('connect').kind, 'error')
  assert.equal((await run('snapshot')).kind, 'error')
  assert.equal((await run('click e4')).kind, 'error')
  assert.equal((await run('disconnect')).kind, 'error')
})
