import { APIError } from 'payload'
import { getAPIContext, apiError, checkSameOrigin } from '@/services/api'
import { readAccountRequest } from '@/services/account-request'
import { finishBrowserChallenge, requestEmailCode, verifyEmailCode } from '@/services/desktop-passwordless'

export const runtime = 'nodejs'

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  try {
    checkSameOrigin(request)
    const { action } = await context.params
    const handler = action === 'request' ? requestEmailCode : action === 'verify' ? verifyEmailCode :
      action === 'confirm' ? finishBrowserChallenge : undefined
    if (!handler) throw new APIError('接口不存在', 404)
    const { req } = await getAPIContext(request, false)
    return Response.json(await handler(req, request, await readAccountRequest(request)), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    return apiError(error)
  }
}
