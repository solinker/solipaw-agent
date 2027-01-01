import { APIError } from 'payload'
import { apiError, checkSameOrigin, getAdminAPIContext } from '@/services/api'
import { readAccountRequest } from '@/services/account-request'
import { readAiCatalog, changeAiCatalog } from '@/services/ai-catalog'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
  try {
    const { payload } = await getAdminAPIContext(request)
    return Response.json(await readAiCatalog(payload.db.pool), { headers })
  } catch (error) { return apiError(error) }
}

export async function POST(request: Request) {
  try {
    checkSameOrigin(request)
    if (!request.headers.get('origin') || request.headers.get('sec-fetch-site') === 'cross-site')
      throw new APIError('请从运营后台管理目录', 403)
    const { req, payload } = await getAdminAPIContext(request)
    const input = await readAccountRequest(request, 64 * 1024)
    return Response.json(await changeAiCatalog(payload.db.pool, req.user!.id, input), { headers })
  } catch (error) { return apiError(error) }
}
