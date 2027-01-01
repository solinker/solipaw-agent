import type { REST_GET } from '@payloadcms/next/routes'
import { apiError, checkSameOrigin } from './api'
import { errorResponse } from './api-errors'
import { toAdminAuthRequest, toProductAuthRequest, toProductAuthResponse } from './auth-realms'

type Handler = ReturnType<typeof REST_GET>
const productAuthEndpoints = new Set([
  'forgot-password', 'init', 'login', 'logout', 'me', 'refresh-token',
  'first-register', 'reset-password', 'unlock', 'verify',
])

export function configuredPayloadREST(handler: Handler, realm: 'product' | 'admin'): Handler {
  return async (request, context) => {
    if (!process.env.DATABASE_URL || !process.env.PAYLOAD_SECRET) {
      return errorResponse('服务暂时不可用，请稍后重试', 503)
    }
    try {
      if (request.method !== 'OPTIONS') checkSameOrigin(request)
    } catch (error) {
      return apiError(error)
    }

    const { slug = [] } = await context.params
    // Product accounts sign in, register, verify and change passwords through /api/account/*,
    // which serialize session writes and rate-limit email. Native auth endpoints would bypass
    // that (unthrottled reset mail, any user unlocking another), so only logout stays open.
    // Admins can still manage the product user directory through collection CRUD.
    const productAuth = slug[0] === 'users' && productAuthEndpoints.has(slug[1])
    if ((realm === 'product' && (slug[0] === 'admin-users' || (productAuth && slug[1] !== 'logout'))) ||
      (realm === 'admin' && productAuth)) {
      return errorResponse('接口不存在', 404)
    }

    const realmRequest = realm === 'product'
      ? toProductAuthRequest(request)
      : toAdminAuthRequest(request)
    const response = await handler(realmRequest, context)
    return realm === 'product' ? toProductAuthResponse(response) : response
  }
}
