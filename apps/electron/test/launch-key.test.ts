import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { openBrowser, type BrowserLaunch } from '@solipaw/engine'
import { chromium } from 'playwright-core'
import { launchKeyClient } from '../src/core/browsers/launch-key'

const input = { hostId: 'a'.repeat(64), payloadSha256: 'b'.repeat(64), profileId: randomUUID() }
const grant = () => randomBytes(32).toString('base64url')
const devPublicKey = 'c'.repeat(64)

test('production issues only one-use credentials and never supplies a trust key', async () => {
  const key = grant()
  let requests = 0
  const issue = launchKeyClient('https://solipaw.com', false, async (url, options) => {
    ++requests
    assert.equal(url, 'https://solipaw.com/api/browser/key')
    assert.equal(options?.credentials, 'omit')
    assert.equal(options?.redirect, 'error')
    assert.equal(options?.cache, 'no-store')
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer account-token')
    assert.deepEqual(JSON.parse(String(options?.body)), input)
    return Response.json({ key })
  })
  await assert.rejects(issue({ ...input, hostId: '' }), /设备或配置/)
  assert.deepEqual(await issue(input, 'account-token'), { key })
  assert.equal(requests, 1)
  for (const invalid of [{ key, devPublicKey }, { key, ticket: 'old' }, { key: randomUUID() }]) {
    const bad = launchKeyClient('https://solipaw.com', true, async () => Response.json(invalid))
    await assert.rejects(bad(input), /开发验签公钥|数据无效/)
  }
})

test('only a development loopback origin can supply the ephemeral verification key', async () => {
  const key = grant()
  const issue = launchKeyClient('http://127.0.0.1:3200', true, async (_url, options) => {
    assert.equal(new Headers(options?.headers).has('authorization'), false)
    return Response.json({ key, devPublicKey })
  })
  assert.deepEqual(await issue(input), { key, loopback: { port: '3200', https: false, publicKey: devPublicKey } })
  await assert.rejects(launchKeyClient('https://localhost', true, async () => Response.json({ key }))(input), /缺少验签公钥/)
  for (const [origin, dev] of [['http://127.0.0.1:3000', false], ['https://example.invalid', true], ['http://solipaw.com', false]] as const) {
    let sent = false
    const blocked = launchKeyClient(origin, dev, async () => { sent = true; return Response.json({ key }) })
    await assert.rejects(blocked(input, 'account-token'), /地址不匹配/)
    assert.equal(sent, false)
  }
})

// Simulate only --fingerprint-describe. Stub Playwright so these cases never open a window.
test('v2 binds the exact config bytes, rejects v1 and preserves signed launches for older builds',
  { skip: process.platform === 'win32' }, async t => {
    const dir = await mkdtemp(path.join(tmpdir(), 'solipaw-lease-probe-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const stale = 'solibrowser_dev_auth_https_port'
    const previous = process.env[stale]
    process.env[stale] = '4103'
    t.after(() => {
      if (previous === undefined) delete process.env[stale]
      else process.env[stale] = previous
    })
    async function executable(version?: number) {
      const file = path.join(dir, 'probe-' + (version ?? 'older'))
      const caps = {
        target_platform: 'macos-arm64', chromium_version: '159.0.8154.59', fingerprint_revision: '0.30.9',
        configuration_schema_version: 1, hardware: { device_memory_gib: { allowed_values: [8] } },
        display: { device_scale_factors: [1, 2], color_depth: '24' },
        launch_auth: version && { protocol_version: version, key_env: 'SOLIBROWSER_KEY', required: true,
          online_concurrency_lease: true, scope: 'browser_process', signed_grant: 'Ed25519',
          payload_binding: 'sha256', single_use_key: true },
      }
      await writeFile(file, `#!/usr/bin/env node
if (process.env.${stale}) process.exit(3)
require('node:fs').writeFileSync(process.argv[2].slice('--fingerprint-describe='.length), ${JSON.stringify(JSON.stringify(caps))})
`, { mode: 0o700 })
      return file
    }
    const key = grant()
    let keys = 0, tickets = 0, hash = ''
    const launch: BrowserLaunch = {
      kind: 'builtin', executablePath: await executable(2), userDataDir: path.join(dir, 'data'),
      profileId: input.profileId, hostId: input.hostId, fingerprint: { os: 'macos', seed: 'd'.repeat(64) },
      requestLaunchKey: async request => {
        ++keys
        assert.equal(request.hostId, input.hostId)
        hash = request.payloadSha256
        return { key, loopback: { port: '3100', publicKey: devPublicKey, https: false } }
      },
      requestTicket: async () => { ++tickets; return 'legacy-ticket' },
    }
    const captured: NodeJS.ProcessEnv[] = []
    t.mock.method(chromium, 'launchPersistentContext', async (_dir: string, options: { env: NodeJS.ProcessEnv; args: string[] }) => {
      const { env, args } = options
      captured.push(env)
      assert.equal(env[stale], undefined)
      assert(!JSON.stringify(args).includes(key))
      const file = args.find(arg => arg.startsWith('--fingerprint-config='))!.slice('--fingerprint-config='.length)
      const raw = await readFile(file, 'utf8')
      assert(!raw.includes(key))
      if (tickets === 0) {
        assert.equal(createHash('sha256').update(raw).digest('hex'), hash)
        assert.equal(JSON.parse(raw).profile_id, input.profileId)
        assert.equal(env.SOLIBROWSER_KEY, key)
        assert.equal(env.SOLIBROWSER_DEV_AUTH_PORT, '3100')
        assert.equal(env.SOLIBROWSER_DEV_AUTH_PUBLIC_KEY, devPublicKey)
      } else {
        const envelope = JSON.parse(raw)
        assert.equal(envelope.ticket, 'legacy-ticket')
        assert.equal(JSON.parse(envelope.payload).profile_id, input.profileId)
        assert.equal(env.SOLIBROWSER_KEY, undefined)
      }
      return { once() {}, async close() {} }
    })
    await (await openBrowser(launch)).close()
    assert.equal(keys, 1)
    assert.equal(tickets, 0)
    assert.equal(captured[0]!.SOLIBROWSER_KEY, undefined)
    await assert.rejects(openBrowser({ ...launch, executablePath: await executable(1) }), /授权协议不兼容/)
    await (await openBrowser({ ...launch, executablePath: await executable() })).close()
    assert.equal(keys, 1)
    assert.equal(tickets, 1)
    assert.equal(process.env[stale], '4103')
  })
