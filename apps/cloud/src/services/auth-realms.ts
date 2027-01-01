import { decodeJwt } from 'jose'
import { parseCookies, type AuthStrategyFunction, type Payload } from 'payload'

// Product and management requests authenticate distinct collections and cookie scopes.
export const PRODUCT_COOKIE_PREFIX = 'payload'
export const ADMIN_COOKIE_PREFIX = 'solipaw-admin'
export const ADMIN_API_ROUTE = '/api/admin/payload'

type AuthRealm = 'product' | 'admin'

// Next's native config loader and route bundles can instantiate this module
// separately. Share only an in-process capability, never a client-supplied flag.
const productHeadersKey = Symbol.for('solipaw.auth.productHeaders')
const authGlobals = globalThis as unknown as Record<symbol, WeakSet<Headers> | undefined>
const productHeaders = authGlobals[productHeadersKey] ??= new WeakSet<Headers>()

function belongsToRealm(token: string, realm: AuthRealm): boolean {
  try {
    // This is only a rejection filter. Payload still verifies the signature,
    // expiry, account and session before trusting any claims.
    return decodeJwt(token).collection === (realm === 'product' ? 'users' : 'admin-users')
  } catch {
    return false
  }
}

function toRealmAuthHeaders(headers: Headers, realm: AuthRealm): Headers {
  const result = new Headers(headers)
  const cookies = parseCookies(headers)
  const prefix = realm === 'product' ? PRODUCT_COOKIE_PREFIX : ADMIN_COOKIE_PREFIX
  const cookieToken = cookies.get(`${prefix}-token`)
  cookies.delete(`${PRODUCT_COOKIE_PREFIX}-token`)
  cookies.delete(`${ADMIN_COOKIE_PREFIX}-token`)

  const authorization = headers.get('authorization')
  if (authorization !== null) {
    const match = /^(?:Bearer|JWT) (.+)$/.exec(authorization)
    if (!match || !belongsToRealm(match[1], realm)) result.delete('authorization')
    // An explicit credential never falls back to a different cookie identity.
  } else if (cookieToken && belongsToRealm(cookieToken, realm)) {
    cookies.set(`${ADMIN_COOKIE_PREFIX}-token`, cookieToken)
  }

  if (cookies.size) {
    result.set('cookie', [...cookies].map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('; '))
  } else {
    result.delete('cookie')
  }
  result.set('DisableAutologin', 'true')
  if (realm === 'product') productHeaders.add(result)
  return result
}

export const toProductAuthHeaders = (headers: Headers): Headers => toRealmAuthHeaders(headers, 'product')
export const toAdminAuthHeaders = (headers: Headers): Headers => toRealmAuthHeaders(headers, 'admin')

function toRealmAuthRequest(request: Request, realm: AuthRealm): Request {
  // Next 16 can pass a proxy over Request; passing that object as Request input
  // breaks Undici's private-state brand check. Copy the public request contract.
  const result = new Request(request.url, {
    method: request.method,
    headers: toRealmAuthHeaders(request.headers, realm),
    signal: request.signal,
    ...(request.body ? { body: request.body, duplex: 'half' } : {}),
  })
  if (realm === 'product') productHeaders.add(result.headers)
  return result
}

export const toProductAuthRequest = (request: Request): Request => toRealmAuthRequest(request, 'product')
export const toAdminAuthRequest = (request: Request): Request => toRealmAuthRequest(request, 'admin')

const withRealmAuthentication = (authenticate: AuthStrategyFunction): AuthStrategyFunction => async (args) => {
  const product = productHeaders.has(args.headers)
  const result = await authenticate({
    ...args,
    headers: product ? args.headers : toAdminAuthHeaders(args.headers),
  })
  const expectedCollection = product ? 'users' : 'admin-users'
  if (result.user?.collection !== expectedCollection) {
    return { user: null }
  }
  return result
}

/** Native Admin RSC/server actions also use this strategy, without a REST wrapper. */
export function installRealmAuthentication(payload: Payload): void {
  if (payload.authStrategies.length !== 1 || payload.authStrategies[0].name !== 'local-jwt') {
    throw new Error('Authentication realms require Payload local JWT as the only authentication strategy')
  }
  payload.authStrategies = payload.authStrategies.map((strategy) => strategy.name === 'local-jwt'
    ? { ...strategy, authenticate: withRealmAuthentication(strategy.authenticate) } : strategy)
}

/** Native REST login, renewal and logout must only mutate the product cookie. */
export function toProductAuthResponse(response: Response): Response {
  const headers = new Headers(response.headers)
  const cookies = headers.getSetCookie()
  headers.delete('set-cookie')
  for (const cookie of cookies) {
    headers.append('set-cookie', cookie.startsWith(`${ADMIN_COOKIE_PREFIX}-token=`)
      ? `${PRODUCT_COOKIE_PREFIX}-token=${cookie.slice(`${ADMIN_COOKIE_PREFIX}-token=`.length)}`
      : cookie)
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
