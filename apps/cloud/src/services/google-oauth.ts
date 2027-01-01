import { createRemoteJWKSet, jwtVerify } from 'jose'
import { APIError } from 'payload'
import { z } from 'zod'
import { loginChallenge } from './login-secrets'

const keys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), {
  timeoutDuration: 5000,
})
export function googleAuthAvailable() {
  try {
    googleOAuthConfig()
    return true
  } catch {
    return false
  }
}
export function googleOAuthConfig() {
  if (process.env.GOOGLE_AUTH_ENABLED !== 'true') throw new APIError('Google 登录暂未启用', 503)
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim()
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim()
  const origin = new URL(process.env.NEXT_PUBLIC_SERVER_URL || '')
  if (
    !clientId ||
    !clientSecret ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash ||
    (origin.protocol !== 'https:' &&
      !(
        origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
      ))
  )
    throw new APIError('Google 登录配置不完整', 503)
  return {
    clientId,
    clientSecret,
    origin: origin.origin,
    redirectUri: origin.origin + '/api/account/google/callback',
  }
}
export function googleAuthorizationURL(state: string, nonce: string, verifier: string) {
  const config = googleOAuthConfig()
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: loginChallenge(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
    access_type: 'online',
  }).toString()
  return url.href
}
export const googleIdentitySchema = z.object({
  sub: z.string().min(1).max(255),
  email: z.email().max(254),
  email_verified: z.boolean(),
  name: z.string().max(256).optional(),
  hd: z.string().max(255).optional(),
})
export type GoogleIdentity = z.infer<typeof googleIdentitySchema>
export function googleEmailAuthoritative(identity: GoogleIdentity) {
  return (
    identity.email_verified &&
    (identity.email.toLowerCase().endsWith('@gmail.com') || Boolean(identity.hd))
  )
}
export async function exchangeGoogleCode(
  code: string,
  nonce: string,
  verifier: string
): Promise<GoogleIdentity> {
  const config = googleOAuthConfig()
  try {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: verifier,
      }),
    })
    if (!response.ok) throw new Error('Exchange rejected')
    const tokens = z.object({ id_token: z.string().max(16384) }).parse(await response.json())
    const { payload } = await jwtVerify(tokens.id_token, keys, {
      algorithms: ['RS256'],
      audience: config.clientId,
      issuer: ['accounts.google.com', 'https://accounts.google.com'],
      requiredClaims: ['exp', 'iat', 'sub', 'nonce'],
      maxTokenAge: '10 minutes',
    })
    if (payload.nonce !== nonce) throw new Error('Nonce mismatch')
    if (payload.azp !== undefined && payload.azp !== config.clientId)
      throw new Error('Authorized party mismatch')
    if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== config.clientId)
      throw new Error('Missing authorized party')
    const identity = googleIdentitySchema.parse(payload)
    if (!identity.email_verified) throw new Error('Email unverified')
    return { ...identity, email: identity.email.toLowerCase() }
  } catch {
    throw new APIError('Google 身份验证失败，请重新登录', 400)
  }
}
