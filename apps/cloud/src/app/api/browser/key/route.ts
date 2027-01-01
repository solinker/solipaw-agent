import { browserKeyRequest, browserKeyResponse } from '@solipaw/api'
import { apiError, checkSameOrigin, getAPIContext } from '@/services/api'
import { readAccountRequest } from '@/services/account-request'
import { getAppPayload } from '@/services/app-payload'
import { browserKey } from '@/services/browser-licenses'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  try {
    checkSameOrigin(request)
    const input = browserKeyRequest.parse(await readAccountRequest(request, 4096))
    // Explicitly invalid sessions must not fall back to anonymous issuance.
    const account = request.headers.has('authorization') ? await getAPIContext(request) : null
    const payload = account?.payload ?? await getAppPayload()
    const owner = account ? Number(account.req.user!.id) : null
    const credential = await browserKey(payload.db.pool, payload.secret, input, owner, request)
    return Response.json(browserKeyResponse.parse(credential), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return apiError(error)
  }
}
