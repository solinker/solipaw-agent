// Run with: SOLIPAW_AUTH_TEST_PORT=<temporary localhost Postgres port> node --import tsx --test tests/desktop-auth.test.mjs
// The isolated, disposable database must be called solipaw_auth_check. Never touches DATABASE_URL from the environment.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { DesktopLoginController } from '../../electron/src/core/account/session/desktop-login.ts'

const { Request, Response, URLSearchParams } = globalThis
const port = Number(process.env.SOLIPAW_AUTH_TEST_PORT)
test('Desktop email codes, browser OAuth and one-time device handoff', { skip: !port }, async t => {
  assert(Number.isInteger(port) && port > 1024 && port <= 65535)
  const origin = 'http://127.0.0.1:3000'
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://postgres:local-auth-test@127.0.0.1:' + port + '/solipaw_auth_check',
    PAYLOAD_SECRET: randomBytes(32).toString('hex'),
    NEXT_PUBLIC_SERVER_URL: origin,
    NEXT_TELEMETRY_DISABLED: '1',
    PAYLOAD_TELEMETRY_DISABLED: '1',
    GITHUB_AUTH_ENABLED: 'true',
    GITHUB_REGISTRATION_ENABLED: 'true',
    GITHUB_CLIENT_ID: 'test-app', GITHUB_CLIENT_SECRET: 'test-secret',
    GOOGLE_AUTH_ENABLED: 'true',
    GOOGLE_CLIENT_ID: 'test-app', GOOGLE_CLIENT_SECRET: 'test-secret',
    RESEND_API_KEY: 'mock', INVITATION_EMAIL_FROM: 'test@example.com',
    TRUSTED_CLIENT_IP_HEADER: 'x-test-ip',
  })
  for (const key of Object.keys(process.env)) if (key.startsWith('ALIYUN_CAPTCHA_')) delete process.env[key]
  const email = randomUUID() + '@gmail.com'
  const clearCooldown = () => {
    const digest = createHmac('sha256', payload.secret).update('desktop-mail:' + email).digest('hex')
    return payload.db.pool.query('UPDATE solinker_registration_limits SET attempts=ARRAY[]::bigint[] WHERE ip_hash=$1', [digest])
  }
  let code = ''
  let providerEmail = email
  let providerId = 1 + Math.floor(Math.random() * 1_000_000_000)
  let providerVerified = true
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    switch (String(url)) {
      case 'https://api.resend.com/emails':
        code = JSON.parse(init.body).text.match(/\b\d{6}\b/)[0]
        return Response.json({ id: 'mock-email' })
      case 'https://captcha.cn-shanghai.aliyuncs.com/':
        return Response.json({ Result: { VerifyResult: new URLSearchParams(init.body).get('CaptchaVerifyParam') === 'passed' } })
      case 'https://github.com/login/oauth/access_token':
        assert.equal(init.body.get('code_verifier').length, 43)
        return Response.json({ access_token: 'test-token' })
      case 'https://api.github.com/user':
        return Response.json({ id: providerId })
      case 'https://api.github.com/user/emails':
        return Response.json([{ email: providerEmail, primary: true, verified: providerVerified }])
      default:
        throw new Error('No external network allowed')
    }
  })
  const { loadMigrations, runMigrations } = await import('../src/services/migration-runner.ts')
  await runMigrations(process.env.DATABASE_URL, await loadMigrations(), { report: false })
  const { createLocalReq } = await import('payload')
  const { getAppPayload } = await import('../src/services/app-payload.ts')
  const payload = await getAppPayload()
  t.after(async () => { await payload.destroy() })
  const { requestEmailCode, verifyEmailCode, finishBrowserChallenge } = await import('../src/services/desktop-passwordless.ts')
  const { startGitHubLogin, authorizeGitHub, callbackGitHub } = await import('../src/services/github-login.ts')
  const { startGoogleLogin } = await import('../src/services/google-login.ts')
  const { completeDesktopLogin, cancelDesktopLogin } = await import('../src/services/desktop-login.ts')
  const request = new Request(origin, { headers: { 'x-test-ip': '192.0.2.' + (1 + Math.floor(Math.random() * 250)) } })
  const req = () => createLocalReq({}, payload)
  let intent, opened, accepted
  const desktop = new DesktopLoginController({
    origin,
    read: async () => intent ?? null,
    write: async value => { intent = value },
    readAccess: async () => null,
    accept: async access => { accepted = access },
    device: async () => ({ installationId: randomUUID() }),
    generation: () => 0,
    open: async url => { opened = new URL(url) },
    async request(path, input) {
      const local = await req()
      switch (path) {
        case '/api/account/email-code/request': return requestEmailCode(local, request, input)
        case '/api/account/email-code/verify': return verifyEmailCode(local, request, input)
        case '/api/account/github/start': return startGitHubLogin(local, request, input)
        case '/api/account/google/start': return startGoogleLogin(local, request, input)
        case '/api/account/desktop-login/complete': return completeDesktopLogin(local, input)
        case '/api/account/desktop-login/cancel': return cancelDesktopLogin(local, input)
        default: assert.fail('unexpected request ' + path)
      }
    },
  })
  await desktop.requestEmailCode({ email, purpose: 'register' })
  assert.equal(code.length, 6)
  const verifier = intent.verifier
  await assert.rejects(desktop.verifyEmailCode(code === '123456' ? '123457' : '123456'), /验证码错误/)
  assert.equal(await desktop.verifyEmailCode(code), 'complete')
  const owner = accepted.owner
  const row = (await payload.db.pool.query('SELECT * FROM users WHERE id=$1', [owner])).rows[0]
  assert.equal(row.email, email)
  assert.equal(row.email_verified, true)
  assert.equal(row.has_local_password, false)
  await assert.rejects(async () => verifyEmailCode(await req(), request, { verifier, code }), /失效/)
  await assert.rejects(desktop.requestEmailCode({ email, purpose: 'login' }), /频繁/)
  await clearCooldown()
  await desktop.requestEmailCode({ email, purpose: 'login' })
  assert.equal(await desktop.verifyEmailCode(code), 'complete')
  assert.equal(accepted.owner, owner)
  await desktop.startOAuth('google')
  assert.equal(opened.pathname, '/api/account/google/authorize')
  assert.equal((await desktop.advance()).status, 'waiting')
  await desktop.cancel()
  assert.equal((await desktop.advance()).status, 'idle')
  await clearCooldown()
  async function github() {
    await desktop.startOAuth('github')
    const start = await authorizeGitHub(await req(), opened.searchParams)
    const url = new URL(start.url)
    assert.equal(url.searchParams.get('scope'), 'user:email')
    const callback = new URL('api/account/github/callback', origin)
    callback.searchParams.set('state', url.searchParams.get('state'))
    callback.searchParams.set('code', 'test')
    await assert.rejects(async () => callbackGitHub(await req(), new Request(callback)), /.+/)
    const browser = new Request(callback, {
      headers: { 'x-test-ip': '198.51.100.' + (1 + Math.floor(Math.random() * 250)), cookie: start.cookie.split(';')[0] },
    })
    const next = await callbackGitHub(await req(), browser)
    await assert.rejects(async () => callbackGitHub(await req(), browser), /失效/)
    return new URL(next, origin)
  }
  const link = await github()
  assert.equal(link.searchParams.get('action'), 'link')
  assert.equal((await desktop.advance()).status, 'waiting')
  await assert.rejects(async () => finishBrowserChallenge(await req(), request, { id: link.searchParams.get('id') }), /失效/)
  assert.equal((await desktop.advance()).status, 'waiting')
  await finishBrowserChallenge(await req(), request, { id: link.searchParams.get('id'), code })
  assert.equal((await desktop.advance()).status, 'complete')
  assert.equal(accepted.owner, owner)
  assert.equal((await github()).pathname, '/auth/desktop')
  assert.equal((await desktop.advance()).status, 'complete')
  assert.equal(accepted.owner, owner)
  providerEmail = randomUUID() + '@gmail.com'
  providerId++
  assert.equal((await github()).pathname, '/auth/desktop')
  assert.equal((await desktop.advance()).status, 'complete')
  assert.notEqual(accepted.owner, owner)
  providerEmail = 'unsupported@example.invalid'
  providerId++
  await assert.rejects(github(), /常见邮箱/)
  providerVerified = false
  await assert.rejects(github(), /已验证的主邮箱/)
  const blockedMail = new Request(origin, { headers: { 'x-test-ip': '203.0.113.8' } })
  await assert.rejects(async () => requestEmailCode(await req(), blockedMail, {
    email: providerEmail, desktopChallenge: 'a'.repeat(43), purpose: 'register',
  }), /常见邮箱/)
  assert.equal((await payload.db.pool.query('SELECT * FROM users WHERE email=$1', [providerEmail])).rowCount, 0)
  await desktop.requestEmailCode({ email: randomUUID() + '@gmail.com', purpose: 'register' })
  for (let i=0; i<5; i++) await assert.rejects(desktop.verifyEmailCode(code === '123456' ? '123457' : '123456'), /验证码错误/)
  await assert.rejects(desktop.verifyEmailCode(code), /失效/)
  await desktop.cancel()
  Object.assign(process.env, {
    ALIYUN_CAPTCHA_PREFIX: 'test', ALIYUN_CAPTCHA_SCENE_ID: 'test',
    ALIYUN_CAPTCHA_ACCESS_KEY_ID: 'test', ALIYUN_CAPTCHA_ACCESS_KEY_SECRET: 'test',
  })
  const another = new Request(origin, { headers: { 'x-test-ip': '203.0.113.99' } })
  await desktop.requestEmailCode({ email: randomUUID() + '@gmail.com', purpose: 'register' })
  assert.equal(await desktop.verifyEmailCode(code), 'waiting')
  assert.equal(opened.pathname, '/auth/desktop/verify')
  const id = opened.searchParams.get('id')
  await assert.rejects(async () => finishBrowserChallenge(await req(), another, { id, captchaVerifyParam: 'invalid' }), /人机验证/)
  assert.equal((await desktop.advance()).status, 'waiting')
  await finishBrowserChallenge(await req(), another, { id, captchaVerifyParam: 'passed' })
  assert.equal((await desktop.advance()).status, 'complete')
})
