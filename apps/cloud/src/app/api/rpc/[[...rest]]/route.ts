import { RPCHandler } from '@orpc/server/fetch'
import { SERVER_RPC_PATH } from '@solipaw/api'
import { apiError, checkSameOrigin } from '../../../../services/api'
import { errorResponse } from '../../../../services/api-errors'
import { serverRouter } from '../../../../services/rpc/router'

export const runtime = 'nodejs'

const handler = new RPCHandler(serverRouter)

async function handle(request: Request) {
  try {
    checkSameOrigin(request)
  } catch (error) {
    return apiError(error)
  }
  const { matched, response } = await handler.handle(request, { prefix: SERVER_RPC_PATH, context: { request } })
  if (!matched) return errorResponse('接口不存在', 404)
  response.headers.set('Cache-Control', 'no-store')
  response.headers.set('X-Content-Type-Options', 'nosniff')
  return response
}

export const GET = handle
export const POST = handle
