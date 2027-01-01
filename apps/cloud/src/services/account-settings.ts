import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import { APIError, type Access, type PayloadRequest } from 'payload'
import { errorResponse } from './api-errors'
import { AccountRequestError } from './account-request'
import { generateExpiredPayloadCookie } from 'payload/shared'
import { z, ZodError } from 'zod'
import type { User } from '../payload-types'
import { newPasswordSchema, passwordConfirmationSchema } from '../lib/password-policy'
import { isProductUser } from '../access/identity'
import { PRODUCT_COOKIE_PREFIX } from './auth-realms'

export interface AccountSettingsDTO {
  user: { id: number; name: string; email: string }
  authentication?: { hasLocalPassword: boolean }
}
export class AccountSettingsError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterSeconds?: number
  ) {
    super(message)
  }
}

export const accountSettingsSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
})
export const accountPasswordSchema = z
  .strictObject({
    currentPassword: z.string().min(1).max(128),
    newPassword: newPasswordSchema,
    confirmPassword: passwordConfirmationSchema,
  })
  .refine((data) => data.newPassword === data.confirmPassword, '两次输入的新密码不一致')
  .refine((data) => data.currentPassword !== data.newPassword, '新密码不能与当前密码相同')

export function getAccountSettingsDTO(user: User): AccountSettingsDTO {
  return {
    user: { id: user.id, name: user.name, email: user.email },
    authentication: { hasLocalPassword: user.hasLocalPassword !== false },
  }
}

// Symbol.for remains identical across server bundles; a JSON caller cannot forge this capability.
const mutationToken = Symbol.for('solipaw.account-settings.mutation')
type AccountMutation = 'settings' | 'password'
function mutationType(req: PayloadRequest): AccountMutation | undefined {
  const value = req.context.accountMutation
  if (
    !isProductUser(req.user) ||
    !value ||
    typeof value !== 'object' ||
    !('token' in value) ||
    value.token !== mutationToken ||
    !('userID' in value) ||
    value.userID !== req.user.id ||
    !('kind' in value)
  )
    return undefined
  return value.kind === 'settings' || value.kind === 'password' ? value.kind : undefined
}
export const accountUpdateAccess: Access = ({ req }) =>
  mutationType(req) ? { id: { equals: req.user!.id } } : false
export function assertAccountUpdateFields(req: PayloadRequest, data: Record<string, unknown>) {
  const kind = mutationType(req)
  if (!kind) throw new APIError('请通过账号设置修改资料', 403)
  const allowed = kind === 'password' ? ['password'] : ['name']
  if (Object.keys(data).some((field) => !allowed.includes(field)))
    throw new APIError('不允许修改这些账号字段', 403)
}
async function withMutation<T>(
  req: PayloadRequest,
  kind: AccountMutation,
  action: () => Promise<T>
): Promise<T> {
  const previous = req.context.accountMutation
  req.context.accountMutation = { token: mutationToken, userID: req.user!.id, kind }
  try {
    return await action()
  } finally {
    if (previous === undefined) delete req.context.accountMutation
    else req.context.accountMutation = previous
  }
}

async function readOwnUser(req: PayloadRequest) {
  if (!isProductUser(req.user)) throw new AccountSettingsError('请先登录', 401)
  return req.payload.findByID({
    collection: 'users',
    id: req.user.id,
    depth: 0,
    req,
    overrideAccess: false,
    showHiddenFields: true,
  })
}

function assertSession(req: PayloadRequest, user: User) {
  const sid = req.user && '_sid' in req.user ? req.user._sid : undefined
  if (
    !sid ||
    !user.sessions?.some(
      (session) => session.id === sid && new Date(session.expiresAt).getTime() > Date.now()
    )
  )
    throw new AccountSettingsError('登录状态已失效，请重新登录', 401)
}

async function withAccountTransaction<T>(
  req: PayloadRequest,
  action: () => Promise<T>
): Promise<T> {
  const transactionID = await req.payload.db.beginTransaction()
  if (!transactionID) throw new AccountSettingsError('账号服务暂时不可用，请稍后重试', 503)
  req.transactionID = transactionID
  try {
    const sessions = req.payload.db.sessions as PostgresAdapter['sessions'] | undefined
    const transaction = sessions?.[String(transactionID)]
    if (!transaction) throw new AccountSettingsError('账号服务暂时不可用，请稍后重试', 503)
    await transaction.db.execute(sql`SET LOCAL lock_timeout = '3s'`)
    await transaction.db.execute(sql`SET LOCAL statement_timeout = '5s'`)
    if (!isProductUser(req.user)) throw new AccountSettingsError('请先登录', 401)
    const lock = await transaction.db.execute<{ locked: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(1397707587, ${req.user.id}::integer) AS locked`
    )
    if (lock.rows[0]?.locked !== true)
      throw new AccountSettingsError('账号有其他操作进行中，请稍后重试', 429, 1)
    const result = await action()
    await req.payload.db.commitTransaction(transactionID)
    return result
  } catch (error) {
    await req.payload.db.rollbackTransaction(transactionID)
    throw error
  } finally {
    delete req.transactionID
  }
}

export async function readAccountSettings(req: PayloadRequest): Promise<AccountSettingsDTO> {
  return getAccountSettingsDTO(await readOwnUser(req))
}
export async function updateAccountSettings(
  req: PayloadRequest,
  raw: unknown
): Promise<AccountSettingsDTO> {
  const input = accountSettingsSchema.parse(raw)
  return withAccountTransaction(req, async () => {
    const user = await readOwnUser(req)
    assertSession(req, user)
    const updated = await withMutation(req, 'settings', () =>
      req.payload.update({
        collection: 'users',
        id: user.id,
        req,
        overrideAccess: false,
        depth: 0,
        data: { name: input.name },
      })
    )
    return getAccountSettingsDTO(updated)
  })
}

export async function changeAccountPassword(
  req: PayloadRequest,
  raw: unknown
): Promise<{ requiresLogin: true }> {
  const input = accountPasswordSchema.parse(raw)
  return withAccountTransaction(req, async () => {
    const user = await readOwnUser(req)
    assertSession(req, user)
    const lockUntil = user.lockUntil ? new Date(user.lockUntil).getTime() : 0
    if (lockUntil > Date.now())
      throw new AccountSettingsError(
        '验证尝试过多，请稍后重试',
        429,
        Math.ceil((lockUntil - Date.now()) / 1000)
      )
    const originalUser = req.user
    try {
      // Payload performs password verification and persists failed login attempts outside this
      // transaction. A successful verification session stays inside it and is cleared below.
      await req.payload.login({
        collection: 'users',
        data: { email: user.email, password: input.currentPassword },
        req,
        overrideAccess: false,
        depth: 0,
      })
    } catch (error) {
      if (error instanceof APIError && error.status === 401)
        throw new AccountSettingsError('当前密码不正确或账号暂时锁定，请检查后重试', 400)
      throw error
    } finally {
      req.user = originalUser
    }
    await withMutation(req, 'password', () =>
      req.payload.update({
        collection: 'users',
        id: user.id,
        data: { password: input.newPassword },
        req,
        overrideAccess: false,
        depth: 0,
      })
    )
    // Payload protects sessions from Local API field updates. Its Postgres adapter replaces
    // the full document for array writes, so preserve the newly saved credentials and all
    // other fields using a raw read in the same transaction, as its auth session helpers do.
    const storedUser = await req.payload.db.findOne({
      collection: 'users',
      where: { id: { equals: user.id } },
      req,
    })
    if (!storedUser) throw new AccountSettingsError('登录状态已失效，请重新登录', 401)
    await req.payload.db.updateOne({
      collection: 'users',
      id: user.id,
      data: {
        ...storedUser,
        sessions: [],
        resetPasswordToken: null,
        resetPasswordExpiration: null,
      },
      req,
      returning: false,
    })
    return { requiresLogin: true as const }
  })
}
export function expiredAccountCookie(req: PayloadRequest): string {
  return generateExpiredPayloadCookie({
    collectionAuthConfig: req.payload.collections.users.config.auth,
    cookiePrefix: PRODUCT_COOKIE_PREFIX,
  })
}

export function accountSettingsErrorResponse(error: unknown): Response {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (error instanceof AccountRequestError)
    return errorResponse(error.message, error.status, { headers })
  if (error instanceof AccountSettingsError) {
    if (error.retryAfterSeconds) headers.set('Retry-After', String(error.retryAfterSeconds))
    return errorResponse(error.message, error.status, {
      headers,
      details: error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : undefined,
    })
  }
  if (error instanceof ZodError) {
    const message =
      error.issues.find((issue) => issue.path[0] === 'newPassword')?.message ||
      error.issues.find((issue) => issue.code === 'custom')?.message ||
      '请检查填写格式，姓名最多 80 字符，新密码须为 8 至 128 字符且至少包含一个英文字母'
    return errorResponse(message, 400, { headers })
  }
  if (error instanceof APIError && (error.status === 401 || error.status === 403))
    return errorResponse(error.status === 401 ? '请先登录' : '请求不被允许', error.status, {
      headers,
    })
  return errorResponse('账号服务暂时不可用，请稍后重试', 503, { headers })
}
