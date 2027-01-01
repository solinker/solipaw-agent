import { APIError, createLocalReq } from 'payload'
import { ZodError } from 'zod'
import { errorResponse } from './api-errors'
import { HumanCheckError } from './human-check'
import { DatabaseSchemaError } from './database-schema'
import { getAppPayload } from './app-payload'
import { isPlatformAdmin, isProductUser } from '../access/identity'
import type { User } from '../payload-types'
import { toAdminAuthHeaders, toProductAuthHeaders } from './auth-realms'

export async function getAPIContext(request: Request, authenticated = true) {
  if (!process.env.DATABASE_URL || !process.env.PAYLOAD_SECRET)
    throw new APIError('服务尚未配置数据库和认证密钥', 503)
  const payload = await getAppPayload()
  const { user } = await payload.auth({ headers: toProductAuthHeaders(request.headers) })
  if (authenticated && (!user || user.collection !== 'users')) throw new APIError('请先登录产品账号', 401)
  if (authenticated && user?.collection === 'users' && user.emailVerified !== true) throw new APIError('请先验证邮箱', 403)
  const req = await createLocalReq({ user: isProductUser(user) ? user : undefined }, payload)
  return { payload, req: req as typeof req & { user: (User & { collection: 'users' }) | null } }
}

export async function getAdminAPIContext(request: Request) {
  if (!process.env.DATABASE_URL || !process.env.PAYLOAD_SECRET)
    throw new APIError('服务尚未配置数据库和认证密钥', 503)
  const payload = await getAppPayload()
  const { user } = await payload.auth({ headers: toAdminAuthHeaders(request.headers) })
  if (!user) throw new APIError('请先登录管理后台', 401)
  if (!isPlatformAdmin({ user })) throw new APIError('仅管理员可以访问', 403)
  const req = await createLocalReq({ user }, payload)
  return { payload, req }
}

export function checkSameOrigin(request: Request) {
  const origin = request.headers.get('origin')
  const expected = process.env.NEXT_PUBLIC_SERVER_URL || new URL(request.url).origin
  if (origin && origin !== new URL(expected).origin) throw new APIError('请求来源不被允许', 403)
}

export function apiError(error: unknown): Response {
  if (error instanceof DatabaseSchemaError || error instanceof HumanCheckError)
    return errorResponse(error.message, error.status, { code: error.code })
  if (error instanceof ZodError)
    return errorResponse('输入格式不正确', 400, { details: { issues: error.issues } })
  if (error instanceof SyntaxError) return errorResponse('请求必须为有效 JSON', 400)
  if (error instanceof APIError)
    return errorResponse(
      error.status >= 500 ? '服务暂时不可用，请稍后重试' : error.message,
      error.status
    )
  return errorResponse('服务暂时不可用，请稍后重试', 500)
}
