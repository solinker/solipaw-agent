import { ORPCError } from '@orpc/server'
import { APIError, type PayloadRequest } from 'payload'
import { loginAccount } from '../account-login'
import { getAPIContext } from '../api'
import { manageDeviceSession, type DeviceSessionInput } from '../device-session'
import { isRegistrationVerificationRequiredError } from '../email-verification-errors'
import { authed, pub } from './base'

async function issue(req: PayloadRequest, input: DeviceSessionInput) {
  const result = await manageDeviceSession(req, input)
  if ('revoked' in result) throw new APIError('登录已过期，请重新登录。', 401)
  return result
}

export const sessionRouter = {
  login: pub.session.login.handler(async ({ input, context }) => {
    const { req } = await getAPIContext(context.request, false)
    let result
    try {
      result = await loginAccount(req, input)
    } catch (error) {
      if (isRegistrationVerificationRequiredError(error))
        throw new ORPCError('FORBIDDEN', { message: '请先验证邮箱', data: { reason: 'email_unverified' } })
      throw error
    }
    if (!result.user || !result.token || !result.exp) throw new APIError('登录服务暂时不可用，请稍后重试', 503)
    return { accessToken: result.token, expiresAt: result.exp * 1000, userId: String(result.user.id) }
  }),
  enroll: authed.session.enroll.handler(({ input, context }) =>
    issue(context.req, { operation: 'enroll', ...input })),
  refresh: pub.session.refresh.handler(async ({ input, context }) => {
    const { req } = await getAPIContext(context.request, false)
    return issue(req, { operation: 'refresh', ...input })
  }),
  revoke: pub.session.revoke.handler(async ({ input, context }) => {
    const { req } = await getAPIContext(context.request, false)
    await manageDeviceSession(req, { operation: 'revoke', ...input })
    return { revoked: true as const }
  }),
  me: authed.session.me.handler(({ context }) => ({
    id: String(context.user.id),
    email: context.user.email,
    name: context.user.name,
  })),
}
