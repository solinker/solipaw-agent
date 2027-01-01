import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import type { BrowserTasks } from '../src/core/agent/browser-task'
import { ExternalSessions } from '../src/core/agent/external'

async function connect() {
  let cleaned = 0
  let calls = 0
  let unblock!: () => void
  let waiting!: () => void
  const dispatch = new Promise<void>(resolve => { waiting = resolve })
  const paused = new Promise<void>(resolve => { unblock = resolve })
  const sessions = new ExternalSessions({
    create() {
      return {
        open: async () => {},
        control: () => true,
        async call() { calls++; waiting(); await paused; return 'Approved' },
        close: async () => { unblock(); cleaned++ },
      }
    },
    forget() {},
  } as unknown as BrowserTasks)
  const port = new AbortController()
  const owner = { scope: 'local', id: randomUUID(), port: port.signal }
  const stream = sessions.connect(owner, randomUUID())
  const first = (await stream.next()).value
  assert(first?.type === 'ready')
  const [httpPort, token] = first.session.split('.')
  const done = stream.next()
  const send = (value = token, body = { name: 'browser_snapshot', arguments: {} }, signal?: AbortSignal) =>
    new Promise<number>((resolve, reject) => {
      const req = request({ method: 'POST', hostname: '127.0.0.1', port: httpPort, path: '/v1/tool', signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + value } },
      res => { res.resume(); resolve(res.statusCode!) })
      req.on('error', reject)
      req.end(JSON.stringify(body))
    })
  return { owner, sessions, port, dispatch, send, done, unblock, cleaned: () => cleaned, calls: () => calls }
}

test('external sessions are bound to the owning port and revoke on desktop disconnect', { timeout: 5000 }, async t => {
  const f = await connect()
  t.after(() => f.sessions.reset())
  const other = new AbortController().signal
  assert.equal(f.sessions.stop({ ...f.owner, port: other }), false)
  assert.equal(f.sessions.control({ ...f.owner, action: 'pause' }, other), false)
  assert.equal(f.sessions.control({ ...f.owner, action: 'pause' }, f.port.signal), true)
  assert.equal((await f.sessions.connect(f.owner, randomUUID()).next()).value?.type, 'closed')
  assert.equal(await f.send('invalid'), 401)
  assert.equal(await f.send(undefined, { name: 'system', arguments: {} }), 400)
  assert.equal(f.calls(), 0)
  const pending = f.send()
  await f.dispatch
  assert.equal(await f.send(), 409)
  f.unblock()
  assert.equal(await pending, 200)
  assert.equal(f.calls(), 1)
  f.port.abort()
  assert.equal((await f.done).value?.type, 'closed')
  assert.equal(f.cleaned(), 1)
  await assert.rejects(f.send())
})

test('a cancelled external request cannot leave a detached pending approval', { timeout: 5000 }, async t => {
  const f = await connect()
  t.after(() => f.sessions.reset())
  const client = new AbortController()
  const pending = f.send(undefined, undefined, client.signal)
  await f.dispatch
  client.abort()
  await assert.rejects(pending)
  assert.equal((await f.done).value?.type, 'closed')
  assert.equal(f.cleaned(), 1)
  await assert.rejects(f.send())
})
