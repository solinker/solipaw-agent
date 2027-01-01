// Only use a disposable local database. The real launch requires an m159 Dev build with loopback auth.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash, createPublicKey, generateKeyPairSync, randomUUID, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { MessageChannel } from 'node:worker_threads'
import { createORPCClient } from '@orpc/client'
import { RPCLink } from '@orpc/client/message-port'
import { chromium } from 'playwright-core'
import { compactVerify } from 'jose'
import { createCore } from '../../electron/src/core/core.ts'
import { verifyBrowserUse } from './browser-use.mjs'
import { verifyAgentIntegrations } from './agent-integrations.mjs'

const { Request, fetch } = globalThis
const port = Number(process.env.SOLIPAW_LEASE_TEST_PORT)
const binary = process.env.SOLIPAW_TEST_BROWSER_EXECUTABLE
const id = () => randomBytes(32).toString('hex')
const sha256 = value => createHash('sha256').update(value).digest('hex')
const tokenFormat = /^[A-Za-z0-9_-]{43}$/

// Use a separate verifier from the service and avoid printing bearer credentials
// or signed payloads in assertion failures.
async function verifyGrant(reply, publicKey, action, input, bearer) {
  assert.equal(reply.status, 200)
  assert.deepEqual(Object.keys(reply.body), ['grant'])
  const { protectedHeader, payload } = await compactVerify(reply.body.grant, publicKey, { algorithms: ['EdDSA'] })
  assert.deepEqual(protectedHeader, { alg: 'EdDSA', typ: 'solibrowser-lease-v2', kid: 'so-dev-lease-v2' })
  const claims = JSON.parse(Buffer.from(payload).toString('utf8'))
  assert.equal(claims.action, action)
  for (const field of ['hostId', 'instanceId', 'nonce', 'payloadSha256', 'version'])
    assert.ok(claims[field] === input[field], 'signed ' + field + ' must match the request')
  assert.ok(claims.credentialHash === sha256(bearer))
  assert.ok(tokenFormat.test(claims.leaseToken))
  assert.ok(/^[a-f0-9-]{36}$/.test(claims.keyId))
  assert.ok(Number.isSafeInteger(claims.iat) && Math.abs(claims.iat - Date.now() / 1000) < 10)
  assert.equal(claims.exp - claims.iat, 90)
  if (action === 'renew') assert.ok(claims.leaseToken === bearer)
  else assert.ok(claims.leaseToken !== bearer)
  return claims
}

test('PostgreSQL leases with native HTTP endpoints', { skip: !port, timeout: 160000 }, async t => {
  assert(Number.isInteger(port) && port > 1024 && port <= 65535)
  Object.assign(process.env, {
    NODE_ENV: 'test', DATABASE_URL: 'postgresql://postgres:local-lease-test@127.0.0.1:' + port + '/solipaw_lease_check',
    PAYLOAD_SECRET: id(), NEXT_PUBLIC_SERVER_URL: 'http://127.0.0.1:3010',
    NEXT_TELEMETRY_DISABLED: '1', PAYLOAD_TELEMETRY_DISABLED: '1', TRUSTED_CLIENT_IP_HEADER: 'x-test-ip',
  })
  process.env.LAUNCH_SIGNING_KEY = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' })
  process.env.LAUNCH_SIGNING_KID = 'isolated-launch-test'
  // Test the loopback-only signing key. Never load a configured production signer.
  for (const name of ['BROWSER_LEASE_SIGNING_KEY', 'BROWSER_LEASE_SIGNING_KID',
    'BROWSER_LEASE_SIGNING_KEY_FILE', 'LAUNCH_SIGNING_KEY_FILE', 'BROWSER_GUEST_SIGNING_KEY', 'BROWSER_GUEST_SIGNING_KID'])
    delete process.env[name]
  const { loadMigrations, runMigrations } = await import('../src/services/migration-runner.ts')
  await runMigrations(process.env.DATABASE_URL, await loadMigrations(), { report: false, log() {} })
  const { getAppPayload } = await import('../src/services/app-payload.ts')
  const payload = await getAppPayload()
  const pool = payload.db.pool
  const retired = await pool.query(`SELECT tablename FROM pg_tables WHERE schemaname='public'
    AND tablename ~ '^solinker_(wallet_|cloud_|credit_|billing_|payment_|subscription_)'`)
  assert.deepEqual(retired.rows, [])
  assert.equal((await pool.query(`SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND column_name='reserved_bytes'`)).rowCount, 0)
  const { POST: key } = await import('../src/app/api/browser/key/route.ts')
  const { POST: lease } = await import('../src/app/api/browser/leases/[action]/route.ts')
  const { POST: rpc } = await import('../src/app/api/rpc/[[...rest]]/route.ts')
  const events = []
  const requestedConfigs = new Set()
  let corruptNextGrant = false, corruptedInstance
  const server = createServer(async (req, res) => {
    try {
      if (req.url === '/probe') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end('<button onclick="this.textContent=42">Test</button>')
        return
      }
      const body = []
      for await (const chunk of req) body.push(chunk)
      const bytes = Buffer.concat(body)
      const request = new Request(origin + req.url, {
        method: req.method, headers: { ...req.headers, 'x-test-ip': '192.0.2.8' }, body: bytes,
      })
      const action = req.url.split('/').at(-1)
      const response = req.url === '/api/browser/key' ? await key(request)
        : req.url.startsWith('/api/rpc/') ? await rpc(request)
          : await lease(request, { params: Promise.resolve({ action }) })
      if (action === 'key' && response.ok) requestedConfigs.add(JSON.parse(bytes.toString()).payloadSha256)
      events.push([action, response.status])
      let data = Buffer.from(await response.arrayBuffer())
      if (corruptNextGrant && action === 'acquire' && response.ok) {
        corruptNextGrant = false
        corruptedInstance = JSON.parse(bytes.toString()).instanceId
        const { grant } = JSON.parse(data.toString())
        const [header, payload, signature] = grant.split('.')
        const damaged = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1)
        data = Buffer.from(JSON.stringify({ grant: [header, payload, damaged].join('.') }))
      }
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(data)
    } catch {
      res.writeHead(500).end()
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await payload.destroy()
  })
  const post = async (action, input, bearer) => {
    const res = await fetch(origin + '/api/browser/' + (action === 'key' ? '' : 'leases/') + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(bearer && { Authorization: 'Bearer ' + bearer }) },
      body: JSON.stringify(input),
    })
    return { status: res.status, body: res.status === 204 ? null : await res.json() }
  }
  const { createLocalReq } = await import('payload')
  const { provisionPersonalAccount } = await import('../src/services/register.ts')
  const { passwordlessProvisionToken } = await import('../src/collections/Users.ts')
  const { insertUserSession, signSessionToken } = await import('../src/services/login-secrets.ts')
  const { adminProvisionToken } = await import('../src/services/admin-provision-capability.ts')
  const req = await createLocalReq({ context: { provisionAccount: true, passwordlessProvision: passwordlessProvisionToken } }, payload)
  const user = await provisionPersonalAccount(payload, req, { name: 'Lease test', email: randomUUID() + '@gmail.com', password: id(), emailVerified: true })
  const expiresAt = new Date(Date.now() + 300000)
  const sid = await insertUserSession(pool, user.id, expiresAt)
  const account = (await signSessionToken(req, user, sid, expiresAt, 240)).token
  const admin = { email: randomUUID() + '@example.com', password: id() }
  const administrator = await payload.create({
    collection: 'admin-users', overrideAccess: true, data: { ...admin, name: 'Lease test' },
    req: await createLocalReq({ context: { adminProvision: adminProvisionToken } }, payload),
  })
  const { token } = await payload.login({ collection: 'admin-users', data: admin })
  const adminApi = await import('../src/app/api/admin/browser-licenses/route.ts')
  const license = (data, actor = token) => {
    const headers = { origin: process.env.NEXT_PUBLIC_SERVER_URL, Authorization: 'Bearer ' + actor, 'Content-Type': 'application/json' }
    const url = origin + '/api/admin/browser-licenses'
    return data ? adminApi.POST(new Request(url, { headers, method: 'POST', body: JSON.stringify({ ...data, ownerId: user.id, reason: '测试授权' }) }))
      : adminApi.GET(new Request(url + '?ownerId=' + user.id, { headers }))
  }
  const hostId = id()
  const keyRequest = { hostId, profileId: randomUUID(), payloadSha256: id() }
  const instance = (config = keyRequest) => ({
    hostId: config.hostId, version: '159.0.8154.59', instanceId: randomUUID(),
    payloadSha256: config.payloadSha256, nonce: randomUUID(),
  })
  const next = (input, overrides) => ({ ...input, nonce: randomUUID(), ...overrides })
  let publicKey
  const issue = async (session, config = keyRequest) => {
    const reply = await post('key', config, session)
    assert.equal(reply.status, 200)
    assert.deepEqual(Object.keys(reply.body).sort(), ['devPublicKey', 'key'])
    const { key, devPublicKey } = reply.body
    assert.ok(tokenFormat.test(key))
    assert.ok(/^[a-f0-9]{64}$/.test(devPublicKey))
    const x = Buffer.from(devPublicKey, 'hex').toString('base64url')
    publicKey ??= createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' })
    assert.ok(publicKey.export({ format: 'jwk' }).x === x, 'all grants use one loopback test signer')
    return key
  }
  const acquire = async (credential, input = instance()) => {
    const reply = await post('acquire', input, credential)
    const grant = reply.status === 200
      ? await verifyGrant(reply, publicKey, 'acquire', input, credential)
      : null
    return { status: reply.status, input, grant }
  }
  const release = async ({ input, grant }) => {
    assert.equal((await post('release', next(input), grant.leaseToken)).status, 204)
  }

  await t.test('registration allocates exactly one free license before the first launch', async () => {
    const rows = await pool.query('SELECT max_concurrency, revoked FROM solipaw_browser_keys WHERE owner_id=$1', [user.id])
    assert.deepEqual(rows.rows, [{ max_concurrency: 1, revoked: false }])
    assert.equal((await (await license()).json()).active, 0)
  })

  await t.test('loopback signing stays separate from production and legacy signing', async () => {
    const { browserLeaseSigner } = await import('../src/services/browser-lease-signature.ts')
    const remote = new Request('https://authorization.invalid/api/browser/key')
    const local = new Request(origin + '/api/browser/key')
    const refused = error => error.status === 503
    assert.throws(() => browserLeaseSigner(remote), refused)
    const legacy = createPublicKey(process.env.LAUNCH_SIGNING_KEY).export({ format: 'jwk' })
    const dev = browserLeaseSigner(local)
    assert.ok(Buffer.from(dev.devPublicKey, 'hex').toString('base64url') !== legacy.x)
    try {
      // A test key with the production identifier must never be accepted.
      process.env.BROWSER_LEASE_SIGNING_KEY = process.env.LAUNCH_SIGNING_KEY
      process.env.BROWSER_LEASE_SIGNING_KID = 'so-prod-2026-11'
      assert.throws(() => browserLeaseSigner(remote), refused)
      assert.throws(() => browserLeaseSigner(local), refused)
    } finally {
      delete process.env.BROWSER_LEASE_SIGNING_KEY
      delete process.env.BROWSER_LEASE_SIGNING_KID
    }
  })

  await t.test('launch credentials bind to host and payload, expire in 60s and can only be consumed once', async () => {
    assert.equal((await post('key', { ...keyRequest, maxConcurrency: 999 })).status, 400)
    assert.equal((await post('key', keyRequest, 'invalid')).status, 401)
    const config = { ...keyRequest, payloadSha256: id() }
    const expired = await issue(account, config)
    const updated = await pool.query(`UPDATE solipaw_browser_launch_keys SET expires_at=now()-interval '1 second'
      WHERE payload_sha256=$1 AND expires_at BETWEEN now()+interval '55 seconds' AND now()+interval '61 seconds'`, [config.payloadSha256])
    assert.equal(updated.rowCount, 1)
    assert.equal((await acquire(expired, instance(config))).status, 401)
    assert.equal((await acquire(await issue(), next(instance(), { hostId: id() }))).status, 401)
    const credential = await issue(account)
    assert.equal((await acquire(credential, next(instance(), { hostId: id() }))).status, 401)
    assert.equal((await acquire(credential, next(instance(), { payloadSha256: id() }))).status, 401)
    assert.equal((await acquire(credential, next(instance(), { nonce: undefined }))).status, 400)
    const replies = await Promise.all(Array.from({ length: 8 }, () => acquire(credential)))
    assert.equal(replies.filter(r => r.status === 200).length, 1)
    assert.equal(replies.filter(r => r.status === 401).length, 7)
    const winner = replies.find(r => r.grant)
    await release(winner)
    assert.equal((await acquire(credential, next(winner.input))).status, 401)
    assert.equal((await (await license()).json()).active, 0)
  })

  await t.test('one free slot per license and host, with signed renewals and independent release', async () => {
    const race = async session => {
      const keys = await Promise.all(Array.from({ length: 6 }, () => issue(session)))
      assert.equal(new Set(keys).size, keys.length)
      const replies = await Promise.all(keys.map(credential => acquire(credential)))
      assert.equal(replies.filter(r => r.status === 200).length, 1)
      assert.equal(replies.filter(r => r.status === 409).length, keys.length - 1)
      return replies.find(r => r.grant)
    }
    const [guest, member] = await Promise.all([race(undefined), race(account)])
    assert.ok(guest.grant.keyId !== member.grant.keyId)
    const otherHost = { ...keyRequest, hostId: id() }
    const other = await acquire(await issue(account, otherHost), instance(otherHost))
    assert.equal(other.status, 200)
    assert.ok(other.grant.keyId === member.grant.keyId)
    assert.equal((await acquire(await issue(account, otherHost), instance(otherHost))).status, 409)
    const { input, grant: { leaseToken, keyId } } = member
    for (const action of ['renew', 'release']) {
      for (const wrong of [{ hostId: id() }, { instanceId: randomUUID() }, { payloadSha256: id() }, { version: '159.0.8154.60' }])
        assert.equal((await post(action, next(input, wrong), leaseToken)).status, 401)
    }
    const renewal = next(input)
    const renewed = await verifyGrant(await post('renew', renewal, leaseToken), publicKey, 'renew', renewal, leaseToken)
    assert.ok(renewed.keyId === keyId)
    assert.equal((await post('renew', renewal, leaseToken)).status, 401)
    assert.equal((await post('release', renewal, leaseToken)).status, 401)
    await release(guest)
    await release(other)
    const nextCredential = await issue(account)
    assert.equal((await acquire(nextCredential)).status, 409)
    await release(member)
    const replacement = await acquire(nextCredential)
    assert.equal(replacement.status, 200, 'failed quota admission must not consume a launch credential')
    await release(replacement)
    assert.equal((await post('renew', next(input), leaseToken)).status, 401)
    assert.equal((await acquire(leaseToken)).status, 401)
  })

  await t.test('renewal and admission serialize across the same lease expiry', async () => {
    const device = { ...keyRequest, hostId: id() }
    const current = await acquire(await issue(account, device), instance(device))
    const spare = await issue(account, device)
    const lock = await pool.connect()
    let pending
    try {
      await lock.query('BEGIN')
      await lock.query(`SELECT pg_advisory_xact_lock(hashtextextended('solipaw/leases/' || key_id::text || '/' || host_hash, 0))
        FROM solipaw_browser_leases WHERE instance_id=$1`, [current.input.instanceId])
      pending = Promise.all([
        post('renew', next(current.input), current.grant.leaseToken),
        acquire(spare, instance(device)),
      ])
      // Wait for both requests to reach the quota lock, then advance the
      // stored deadline. Neither request may decide from a stale snapshot.
      let waiting = 0
      for (let attempt = 0; attempt < 80 && waiting < 2; attempt++) {
        await sleep(15)
        const result = await lock.query(`SELECT count(*)::int AS waiting FROM pg_locks w
          JOIN pg_locks held USING (locktype,database,classid,objid,objsubid)
          WHERE held.pid=pg_backend_pid() AND held.locktype='advisory' AND NOT w.granted`)
        waiting = result.rows[0].waiting
      }
      assert.equal(waiting, 2, 'renew and acquire must wait on the same key and host')
      await lock.query(`UPDATE solipaw_browser_leases SET expires_at=clock_timestamp()-interval '1 second'
        WHERE instance_id=$1`, [current.input.instanceId])
      await lock.query('COMMIT')
    } catch (error) {
      await lock.query('ROLLBACK')
      await Promise.allSettled([pending])
      throw error
    } finally {
      lock.release()
    }
    const [renewed, replacement] = await pending
    assert.equal(renewed.status, 401)
    assert.equal(replacement.status, 200)
    await release(replacement)
  })

  await t.test('admin changes, per-host limit 2, expiry, stale edits and revocation', async () => {
    const initial = await (await license()).json()
    assert.equal(initial.maxConcurrency, 1)
    const update = { maxConcurrency: 2, revoked: false, revision: initial.revision }
    assert.equal((await license(update, account)).status, 401)
    const response = await license(update)
    assert.equal(response.status, 200)
    const { revision } = await response.json()
    assert.equal((await license(update)).status, 409)
    const keys = await Promise.all(Array.from({ length: 6 }, () => issue(account)))
    const replies = await Promise.all(keys.map(credential => acquire(credential)))
    assert.equal(replies.filter(row => row.status === 200).length, 2)
    assert.equal(replies.filter(row => row.status === 409).length, 4)
    const otherHost = { ...keyRequest, hostId: id() }
    const other = await acquire(await issue(account, otherHost), instance(otherHost))
    assert.equal(other.status, 200)
    const counts = await (await license()).json()
    assert.equal(counts.active, 3)
    assert.equal(counts.devices, 2)
    const expired = replies.find(row => row.grant)
    await pool.query("UPDATE solipaw_browser_leases SET expires_at=now()-interval '1 second' WHERE instance_id=$1", [expired.input.instanceId])
    assert.equal((await post('renew', next(expired.input), expired.grant.leaseToken)).status, 401)
    assert.equal((await acquire(await issue(account))).status, 200)
    const unused = await issue(account)
    assert.equal((await license({ ...update, revision, revoked: true })).status, 200)
    assert.equal((await post('renew', next(other.input), other.grant.leaseToken)).status, 401)
    assert.equal((await post('key', keyRequest, account)).status, 401)
    assert.equal((await acquire(unused)).status, 401)
    await release(other)
    const logs = await pool.query('SELECT revoked FROM solipaw_browser_license_log WHERE admin_id=$1 ORDER BY id', [administrator.id])
    assert.deepEqual(logs.rows.map(row => row.revoked), [false, true])
    assert.equal((await license({ ...update, revision: revision + 1 })).status, 200)
    await pool.query('DELETE FROM solipaw_browser_leases WHERE key_id IN (SELECT id FROM solipaw_browser_keys WHERE owner_id=$1)', [user.id])
  })
  events.length = 0
  requestedConfigs.clear()
  if (binary && process.env.SOLIPAW_TEST_AGENT_UI === '1') {
    await t.test('Electron UI: pair locally, leave, approve reads, save actions and inspect an interrupted task', async () => {
      const { verifyDesktopAgent } = await import('../../electron/test/agent-live.mjs')
      await verifyDesktopAgent({ binary, origin, events })
    })
    events.length = 0
    requestedConfigs.clear()
  }
  await t.test('m159 Dev: guest and paid concurrency, tab reuse, renewal and release', { skip: !binary }, async sub => {
    assert.match(binary, /FingerprintDev\//, 'Only run the local authorization test with a Dev build')
    const dir = await mkdtemp(path.join(tmpdir(), 'solipaw-real-lease-'))
    process.env.SOLIPAW_BROWSER_EXECUTABLE = binary
    const launch = chromium.launchPersistentContext.bind(chromium)
    // No changes to production launch flags. Only bind the test to a non-interactive browser.
    sub.mock.method(chromium, 'launchPersistentContext', async (directory, options) => {
      assert.equal(options.executablePath, binary)
      assert.equal(options.env.SOLIBROWSER_DEV_AUTH_PORT, String(server.address().port))
      assert.ok(tokenFormat.test(options.env.SOLIBROWSER_KEY))
      assert.ok(/^[a-f0-9]{64}$/.test(options.env.SOLIBROWSER_DEV_AUTH_PUBLIC_KEY))
      assert(!JSON.stringify(options.args).includes(options.env.SOLIBROWSER_KEY))
      for (const name of ['PAYLOAD_SECRET', 'LAUNCH_SIGNING_KEY', 'DATABASE_URL', 'BROWSER_LEASE_SIGNING_KEY'])
        assert.ok(!(name in options.env), 'server-only credentials must not reach the browser')
      const configPath = options.args.find(arg => arg.startsWith('--fingerprint-config=')).slice('--fingerprint-config='.length)
      const raw = await readFile(configPath, 'utf8')
      const config = JSON.parse(raw)
      assert.ok(config.profile_id && !('ticket' in config) && !('payload' in config))
      assert.ok(requestedConfigs.has(sha256(raw)), 'launch must use the exact bytes authorized by Cloud')
      assert.ok(!raw.includes(options.env.SOLIBROWSER_KEY))
      return launch(directory, { ...options, headless: true, args: [...options.args, '--use-mock-keychain'] })
    })
    const core = createCore({
      development: true, version: '0.0.0', platform: process.platform, arch: process.arch, dataDirectory: dir,
      logsDirectory: path.join(dir, 'logs'), updateId: randomUUID(), localKey: randomBytes(32).toString('base64'), serverOrigin: origin,
    }, { log() {}, notify() {}, revealPath() {}, openExternal() {}, fetch })
    const { port1, port2 } = new MessageChannel()
    core.connect(port1)
    const client = createORPCClient(new RPCLink({ port: port2 }))
    port2.start()
    sub.after(async () => {
      port1.close()
      port2.close()
      await core.close()
      await rm(dir, { recursive: true, force: true })
    })
    const make = async name => {
      const profile = { id: randomUUID(), name, kernel: 'm159', revision: 1, sync: [], startup: { mode: 'blank' },
        config: { os: 'macos', seed: id() } }
      await client.browsers.manage({ action: 'saveFingerprint', profile })
      return { id: profile.id }
    }
    const a = await make('A'), b = await make('B')
    assert.equal(events.length, 0)
    const browsers = core.services.workspace.active.fingerprintBrowsers
    const checkPage = async ref => {
      const context = browsers.mirrorContext(ref.id)
      assert.ok(context)
      const page = await context.newPage()
      await page.goto(origin + '/probe')
      await page.locator('button').click({ timeout: 3000 })
      assert.equal(await page.locator('button').textContent(), '42')
      assert.match(context.browser().version(), /^159\./)
      return page
    }
    try {
      await client.browsers.open(a)
      await client.browsers.open(a)
      const page = await checkPage(a)
      await verifyBrowserUse({ client, page, profileId: a.id, origin, events })
      await verifyAgentIntegrations({ client, page, profileId: a.id, origin, sub })
      sub.diagnostic('Pi + Playwright MCP: authorized click, follow-up, manual takeover and tab isolation passed')
      assert.equal(events.filter(([action]) => action === 'acquire').length, 1)
      await assert.rejects(client.browsers.open(b), /并发名额已用完/)
      assert.equal(browsers.activeCount(), 1)
      assert.equal(events.at(-1)[1], 409)
      sub.diagnostic('A is running on ' + page.context().browser().version() + ', B denied with 409')
      for (let i = 0; i < 42 && !events.some(([action]) => action === 'renew'); i++) await sleep(1000)
      assert.ok(events.some(([action,status]) => action === 'renew' && status === 200))
      assert.equal(await page.locator('button').textContent(), '42')
      await client.browsers.close(a)
      assert.deepEqual(events.at(-1), ['release', 204])
      await client.browsers.open(b)
      await checkPage(b)
      await client.browsers.close(b)
      assert.deepEqual(events.at(-1), ['release', 204])
      assert.equal(browsers.activeCount(), 0)
      assert.equal(events.filter(([action]) => action === 'key').length, 3)
      assert.equal(events.filter(([action]) => action === 'ticket').length, 0)
      sub.diagnostic('Guest: ' + JSON.stringify(events))
      events.length = 0
      // Reuse the test account session. The native browser still authenticates
      // with Cloud and must not request a second configuration ticket.
      const third = await make('C')
      sub.mock.method(core.services.account, 'owner', async () => String(user.id))
      sub.mock.method(core.services.account, 'accessToken', async () => account)
      await Promise.all([client.browsers.open(a), client.browsers.open(b)])
      await checkPage(a)
      await checkPage(b)
      assert.equal((await (await license()).json()).active, 2)
      await assert.rejects(client.browsers.open(third), /并发名额已用完/)
      await client.browsers.close(a)
      await client.browsers.open(third)
      await checkPage(third)
      await client.browsers.close(b)
      await client.browsers.close(third)
      assert.equal((await (await license()).json()).active, 0)
      assert.equal(browsers.activeCount(), 0)
      assert.equal(events.filter(([action]) => action === 'key').length, 4)
      assert.equal(events.filter(([action]) => action === 'ticket').length, 0)
    } finally { sub.diagnostic('Limit 2: ' + JSON.stringify(events)) }

    // A 200 response alone must never authorize the browser. The test intercepts
    // the signed response after Cloud has already allocated the database slot.
    corruptNextGrant = true
    try {
      await assert.rejects(client.browsers.open(a), /无法验证浏览器授权签名/)
      assert.ok(corruptedInstance)
      assert.equal(browsers.activeCount(), 0)
      assert.deepEqual(events.at(-1), ['acquire', 200])
      sub.diagnostic('A corrupted lease signature was rejected before opening a session')
    } finally {
      if (corruptedInstance)
        await pool.query('DELETE FROM solipaw_browser_leases WHERE instance_id=$1', [corruptedInstance])
    }
  })
})
