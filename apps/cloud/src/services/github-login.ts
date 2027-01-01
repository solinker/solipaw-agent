import { APIError, type PayloadRequest } from 'payload'
import { z } from 'zod'
import { desktopChallengeSchema } from '@solipaw/contracts'
import { authorizeAttempt, authPool, createAttempt, expired } from './desktop-passwordless'
import { loginChallenge, loginDigest, loginSecret } from './login-secrets'
import { clientIPKey } from './registration-ip'
import { consumePasswordResetAttempt } from './registration-limits'

function config() {
  const clientId = process.env.GITHUB_CLIENT_ID?.trim()
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim()
  const origin = URL.parse(process.env.NEXT_PUBLIC_SERVER_URL || '')
  if (process.env.GITHUB_AUTH_ENABLED !== 'true' || !clientId || !clientSecret || !origin || origin.username ||
      origin.password || (origin.protocol !== 'https:' &&
        !(origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))))
    throw new APIError('GitHub 登录尚未配置', 503)
  return { clientId, clientSecret, origin: origin.origin, redirectUri: origin.origin + '/api/account/github/callback' }
}

export async function startGitHubLogin(req: PayloadRequest, request: Request, raw: unknown) {
  const { origin } = config()
  const { desktopChallenge } = z.strictObject({ desktopChallenge: desktopChallengeSchema }).parse(raw)
  await consumePasswordResetAttempt(authPool(req), clientIPKey(request, 'desktop-github'))
  const ticket = loginSecret()
  const { id, expiresAt } = await createAttempt(req, desktopChallenge, 'github', { launch: loginDigest(ticket) })
  const authorizeURL = new URL('/api/account/github/authorize', origin)
  authorizeURL.search = new URLSearchParams({ id, ticket }).toString()
  return { authorizeURL: authorizeURL.href, expiresAt }
}

const cookieName = (id: string) => 'solipaw-github-' + id

export async function authorizeGitHub(req: PayloadRequest, params: URLSearchParams) {
  const { clientId, redirectUri } = config()
  const id = z.uuid().parse(params.get('id'))
  const ticket = desktopChallengeSchema.parse(params.get('ticket'))
  const verifier = loginSecret()
  const state = id + '.' + loginSecret()
  const result = await authPool(req).query(`
    UPDATE solipaw_desktop_auth a SET state_digest=$3, launch_digest=NULL
    FROM solinker_desktop_logins d WHERE a.id=$1 AND a.launch_digest=$2 AND d.id=a.id
    AND d.expires_at>now() AND a.purpose='github' AND NOT d.approved`,
    [id, loginDigest(ticket), loginDigest(state + ':' + verifier)])
  if (!result.rowCount) throw expired()
  const url = new URL('https://github.com/login/oauth/authorize')
  url.search = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, state, scope: 'user:email',
    code_challenge: loginChallenge(verifier), code_challenge_method: 'S256',
  }).toString()
  const cookie = cookieName(id) + '=' + verifier + '; Path=/api/account/github/callback; HttpOnly; SameSite=Lax; Max-Age=600' +
    (new URL(redirectUri).protocol === 'https:' ? '; Secure' : '')
  return { url: url.href, cookie }
}

async function exchange(code: string, verifier: string) {
  const { clientId, clientSecret, redirectUri } = config()
  const signal = AbortSignal.timeout(15_000)
  const token = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST', signal, redirect: 'error', headers: { accept: 'application/json' },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code_verifier: verifier }),
  })
  if (!token.ok) throw expired()
  const { access_token } = z.object({ access_token: z.string().min(1) }).parse(await token.json())
  const get = async (path: string) => {
    const response = await fetch('https://api.github.com/user' + path, {
      signal, redirect: 'error',
      headers: { authorization: 'Bearer ' + access_token, accept: 'application/vnd.github+json', 'user-agent': 'Solipaw' },
    })
    if (!response.ok) throw expired()
    return response.json() as Promise<unknown>
  }
  const [account, addresses] = await Promise.all([get(''), get('/emails')])
  const { id } = z.object({ id: z.number().int().positive() }).parse(account)
  const primary = z.array(z.object({
    primary: z.boolean(), verified: z.boolean(), email: z.string(),
  })).parse(addresses).find(row => row.primary && row.verified)
  if (!primary) throw new APIError('GitHub 未返回已验证的主邮箱。', 403)
  return { githubId: String(id), email: z.email().max(254).parse(primary.email).toLowerCase() }
}

export async function callbackGitHub(req: PayloadRequest, request: Request) {
  const params = new URL(request.url).searchParams
  const state = z.string().max(100).parse(params.get('state'))
  const id = z.uuid().parse(state.split('.')[0])
  const prefix = cookieName(id) + '='
  const verifier = desktopChallengeSchema.parse(
    request.headers.get('cookie')?.split(';').map(value => value.trim()).find(value => value.startsWith(prefix))?.slice(prefix.length))
  const claim = await authPool(req).query(`
    UPDATE solipaw_desktop_auth a SET state_digest=NULL FROM solinker_desktop_logins d
    WHERE a.id=$1 AND a.state_digest=$2 AND d.id=a.id AND d.expires_at>now() AND NOT d.approved`,
    [id, loginDigest(state + ':' + verifier)])
  if (!claim.rowCount) throw expired()
  try {
    const code = z.string().min(1).max(1024).parse(params.get('code'))
    const { email, githubId } = await exchange(code, verifier)
    await authPool(req).query('UPDATE solipaw_desktop_auth SET email=$2,github_id=$3,verified=true WHERE id=$1', [id, email, githubId])
    return (await authorizeAttempt(req, request, id)) ?? '/auth/desktop'
  } catch (error) {
    await authPool(req).query('DELETE FROM solinker_desktop_logins WHERE id=$1 AND approved=false', [id])
    throw error
  }
}
