// Exercise the same authorized m159 page through chat recordings, workflows and a separate stdio client.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { request as post } from 'node:http'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const entry = fileURLToPath(new URL('../../../packages/mcp-server/src/stdio.js', import.meta.url))
const options = () => ({ signal: globalThis.AbortSignal.timeout(40_000) })
const invoke = promisify(execFile)

export async function verifyAgentIntegrations({ client, page, profileId, origin, sub }) {
  const index = await client.workflows.list()
  const { scope } = index
  const button = page.locator('button')
  const position = page.context().pages().indexOf(page) + 1
  const choose = progress => {
    const tab = progress.tabs.find(item => item.position === position)
    assert.equal(tab.origin, origin)
    return { action: 'select', requestId: progress.requestId, pageId: tab.id }
  }
  const recording = index.recordings[0]
  assert.equal(recording.profileId, profileId)
  assert.deepEqual(recording.steps, ['Test', 'Manual'].map(label => ({ kind: 'click', source: origin, role: 'button', label })))
  const { items: [workflow], recordings } = await client.workflows.change({ scope, command: {
    action: 'save', recording: { id: recording.id, revision: recording.revision },
    definition: { profileId, steps: recording.steps.slice(0, 1), name: 'Recorded action', schedule: null },
  } })
  assert.equal(recordings.length, 0)
  await button.evaluate(el => { el.textContent = 'Test' })
  const runs = await client.workflows.run({
    scope, id: workflow.id, revision: workflow.revision, from: 0, occurrence: null, values: [],
  }, options())
  let verified = 0
  let grants = 0
  for await (const event of runs) {
    if (event.type === 'finish') {
      assert.equal(event.result.status, 'complete')
      verified = event.result.verified
    } else {
      const { runId, progress } = event
      if (progress.phase === 'selecting') assert((await client.workflows.control({ scope, runId, ...choose(progress) })).ok)
      if (progress.phase === 'approval') {
        grants++
        assert((await client.workflows.control({ scope, runId, action: 'approve', requestId: progress.requestId })).ok)
      }
    }
  }
  assert.equal(verified, 1)
  assert.equal(grants, 3)
  assert.equal(await button.getAttribute('data-clicks'), '3')
  assert.equal(await button.textContent(), '42')
  sub.diagnostic('Saved an approved conversation action, resolved the label afresh and replayed it exactly once.')

  const id = randomUUID()
  const stream = await client.external.connect({ scope, profileId, id }, options())
  const ready = Promise.withResolvers()
  const consume = (async () => {
    for await (const event of stream) {
      if (event.type === 'ready') ready.resolve(event.session)
      if (event.type === 'closed') ready.reject(new Error(event.message))
      if (event.type !== 'progress') continue
      const { progress } = event
      if (progress.phase === 'selecting') assert((await client.external.control({ scope, id, ...choose(progress) })).ok)
      if (progress.phase === 'approval') {
        assert(!progress.canTrustReads)
        assert(!(await client.external.control({ scope, id, action: 'approve', requestId: randomUUID() })).ok)
        assert((await client.external.control({ scope, id, action: 'approve', requestId: progress.requestId })).ok)
        grants++
      }
    }
  })()
  void consume.catch(ready.reject)
  const sdk = new Client({ name: 'solipaw-integration', version: '1' })
  const home = await mkdtemp(join(tmpdir(), 'solipaw-external-client-'))
  try {
    const session = await ready.promise
    const [port, token] = session.split('.')
    const request = (authorization, headers = {}) => new Promise((resolve, reject) => {
      post('http://127.0.0.1:' + port + '/v1/tool', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + authorization, ...headers },
      }, res => { res.resume(); resolve(res.statusCode) }).on('error', reject)
        .end(JSON.stringify({ name: 'browser_snapshot', arguments: {} }))
    })
    assert.equal(await request('bad'), 401)
    assert.equal(await request(token, { origin }), 403)
    assert.equal(await request(token, { 'sec-fetch-mode': 'cors' }), 403)
    assert.equal(grants, 3)
    const env = { HOME: home, USERPROFILE: home, SOLIPAW_SESSION: session }
    await sdk.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env }))
    assert.equal((await sdk.listTools()).tools.length, 8)
    const call = async (name, args = {}) => {
      const result = await sdk.callTool({ name, arguments: args })
      assert(!result.isError, result.content[0].text)
      return result.content[0].text
    }
    const snapshot = await call('browser_snapshot')
    const target = snapshot.match(/button "42" \[ref=(e\d+)\]/)?.[1]
    assert(target)
    await button.evaluate(el => { el.onmouseenter = () => el.insertAdjacentHTML('afterend', '<p>Options</p>') })
    await page.mouse.move(300, 300)
    assert.match(await call('browser_hover', { target }), /Options/)
    assert.match(await call('browser_wait_for', { text: 'Options', timeoutMs: 1000 }), /Options/)
    assert.equal(grants, 8)
    sub.diagnostic('External MCP stdio verified on m159, including pairing, origin checks, hover and wait.')
    let clicks = 3
    for (const [adapter, probe] of [
      ['DeepSeek Harness', process.env.SOLIPAW_TEST_DSH_VERIFY],
      ['Pi SDK', process.env.SOLIPAW_TEST_PI_VERIFY],
    ]) {
      if (!probe) continue
      const before = grants
      await button.evaluate(el => { el.textContent = 'Save'; el.onclick = () => { el.textContent = 'Saved' } })
      const { stdout } = await invoke(process.execPath, [probe, '--live'],
        { env: { ...env, PI_OFFLINE: '1', DO_NOT_TRACK: '1' }, cwd: home, timeout: 25_000 })
      assert.match(stdout, /(?:DSH Cordis|Pi SDK) verified/)
      assert.equal(await button.textContent(), 'Saved')
      assert.equal(await button.getAttribute('data-clicks'), String(++clicks))
      assert.equal(grants, before + 3)
      sub.diagnostic(adapter + ' native tools performed a verified click on m159.')
    }
    assert.equal((await client.workflows.list()).recordings.length, 0)
    const { revision } = await client.plugins.list()
    const changed = await client.plugins.change({ scope, revision,
      command: { action: 'toggle', id: 'solipaw.browser', enabled: false } })
    await consume
    const denied = await sdk.callTool({ name: 'browser_snapshot', arguments: {} })
    assert.equal(denied.isError, true)
    await client.plugins.change({ scope, revision: changed.revision,
      command: { action: 'toggle', id: 'solipaw.browser', enabled: true } })
    assert.equal(page.isClosed(), false)
    sub.diagnostic('Disabling the browser plugin revoked the running external grant and preserved the user tab.')
  } finally {
    await client.external.stop({ scope, id })
    await sdk.close()
    await consume
    await rm(home, { recursive: true, force: true })
    await button.evaluate(el => { el.textContent = '42' })
  }
}
