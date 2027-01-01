import { APIError } from 'payload'
import { apiError, checkSameOrigin, getAdminAPIContext } from '@/services/api'
import { readAccountRequest } from '@/services/account-request'
import { readBrowserLicense, updateBrowserLicense } from '@/services/admin-browser-licenses'

const headers = { 'Cache-Control': 'no-store' }

export async function GET(request: Request) {
  try {
    const { payload } = await getAdminAPIContext(request)
    return Response.json(await readBrowserLicense(payload.db.pool, Object.fromEntries(new URL(request.url).searchParams)), { headers })
  } catch (error) { return apiError(error) }
}

export async function POST(request: Request) {
  try {
    checkSameOrigin(request)
    if (!request.headers.get('origin') || request.headers.get('sec-fetch-site') === 'cross-site')
      throw new APIError('请从管理后台调整授权', 403)
    const { req, payload } = await getAdminAPIContext(request)
    return Response.json(await updateBrowserLicense(payload.db.pool, req.user!.id, await readAccountRequest(request)), { headers })
  } catch (error) { return apiError(error) }
}
