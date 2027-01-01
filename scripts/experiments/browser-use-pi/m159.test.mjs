import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { openBrowser } from '../../../packages/engine/dist/index.js'
import { DeviceIdentityStore } from '../../../apps/electron/src/core/account/session/device-identity.ts'
import { launchKeyClient } from '../../../apps/electron/src/core/browsers/launch-key.ts'

const { Request, fetch } = globalThis
const binary = process.env.SOLIPAW_TEST_BROWSER_EXECUTABLE
const dir = process.env.SOLIPAW_BU_FIXTURE
const port = Number(process.env.SOLIPAW_BU_PG_PORT)
const fixture = `<!doctype html><title>Operator handoff</title>
<button onclick="render(1)">Increment</button><button onclick="render(10)">Operator</button>
<output>Count 0</output><script>let value=0; function render(n) {
 document.querySelector('output').textContent = 'Count ' + (value+=n)
}</script>`
const seed = () => randomBytes(32).toString('hex')

test('Browser Use Pi on an already authorized m159 Dev tab', { skip: !binary, timeout: 75_000 }, async t => {
  assert(binary.includes('FingerprintDev/'))
  assert(dir && Number.isInteger(port) && port > 1024 && port <= 65535)
  const { exercise } = await import(pathToFileURL(join(dir, 'scenario.mjs')).href)
  const events = []
  const server = createServer(async (req, res) => {
    try {
      if (req.url === '/fixture') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(fixture)
      if (!/^\/api\/browser\/(?:key|leases\/(?:acquire|renew|release))$/.test(req.url) || req.method !== 'POST')
        return res.writeHead(404).end()
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const request = new Request(origin + req.url, {
        method: 'POST', headers: { ...req.headers, 'x-test-ip': '192.0.2.20' }, body: Buffer.concat(chunks),
      })
      const action = req.url.split('/').at(-1)
      const reply = action === 'key' ? await key(request) : await lease(request, { params: Promise.resolve({ action }) })
      events.push([action, reply.status])
      res.writeHead(reply.status, Object.fromEntries(reply.headers))
      res.end(Buffer.from(await reply.arrayBuffer()))
    } catch {
      res.writeHead(500).end()
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })
  Object.assign(process.env, {
    NODE_ENV: 'test', PAYLOAD_SECRET: seed(), TRUSTED_CLIENT_IP_HEADER: 'x-test-ip',
    NEXT_PUBLIC_SERVER_URL: origin, NEXT_TELEMETRY_DISABLED: '1', PAYLOAD_TELEMETRY_DISABLED: '1',
    DATABASE_URL: `postgresql://postgres:local-bu-test@127.0.0.1:${port}/solipaw_bu_check`,
  })
  const { loadMigrations, runMigrations } = await import('../../../apps/cloud/src/services/migration-runner.ts')
  await runMigrations(process.env.DATABASE_URL, await loadMigrations(), { log() {} })
  const { getAppPayload } = await import('../../../apps/cloud/src/services/app-payload.ts')
  const payload = await getAppPayload()
  t.after(() => payload.destroy())
  const { POST: key } = await import('../../../apps/cloud/src/app/api/browser/key/route.ts')
  const { POST: lease } = await import('../../../apps/cloud/src/app/api/browser/leases/[action]/route.ts')

  const userDataDir = join(dir, 'profile')
  const launch = chromium.launchPersistentContext.bind(chromium)
  t.mock.method(chromium, 'launchPersistentContext', (profile, options) => launch(profile, {
    ...options, headless: true, args: [...options.args, '--use-mock-keychain',
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'],
  }))
  const { machineHash } = await new DeviceIdentityStore(dir).read()
  assert(machineHash)
  const session = await openBrowser({
    kind: 'builtin', executablePath: binary, hostId: machineHash, profileId: randomUUID(), userDataDir,
    fingerprint: { os: 'macos', seed: seed() }, requestLaunchKey: launchKeyClient(origin, true, fetch),
  })
  try {
    assert.match(session.context.browser().version(), /^159\./)
    const page = await session.page()
    await page.goto(origin + '/fixture')
    const other = await session.context.newPage()
    const control = await session.context.newCDPSession(page)
    const { targetInfo: { targetId } } = await control.send('Target.getTargetInfo')
    await control.detach()
    const [cdpPort, path] = (await readFile(join(userDataDir, 'DevToolsActivePort'), 'utf8')).trim().split('\n')
    assert(/^\d+$/.test(cdpPort) && /^\/devtools\/browser\/[a-z0-9-]+$/i.test(path))
    const metrics = await exercise({
      page, targetId, cdpUrl: 'ws://127.0.0.1:' + cdpPort + path, workspace: join(dir, 'workspace'),
    })
    assert.equal(page.isClosed(), false)
    assert.equal(other.isClosed(), false)
    assert.equal(other.url(), 'about:blank')
    await page.getByRole('button', { name: 'Increment' }).click()
    assert.equal(await page.locator('output').innerText(), 'Count 12')
    assert.deepEqual(events.filter(([action]) => action !== 'renew'), [['key', 200], ['acquire', 200]])
    t.diagnostic(JSON.stringify({ kernel: session.context.browser().version(), ...metrics }))
  } finally {
    await session.close()
  }
  assert.deepEqual(events.at(-1), ['release', 204])
  t.diagnostic(JSON.stringify({ authorization: events }))
})
