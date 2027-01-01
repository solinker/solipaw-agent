import { browserLeaseRequest } from '@solipaw/api'
import { checkSameOrigin } from '@/services/api'
import { getAppPayload } from '@/services/app-payload'
import { readAccountRequest } from '@/services/account-request'
import { browserLease } from '@/services/browser-licenses'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'no-store' }
const reject = (status: number) => Response.json({}, { status, headers })

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params
  if (action !== 'acquire' && action !== 'renew' && action !== 'release') return reject(404)
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) return reject(401)
  try {
    checkSameOrigin(request)
    const input = browserLeaseRequest.safeParse(await readAccountRequest(request, 4096))
    if (!input.success) return reject(400)
    const payload = await getAppPayload()
    const result = await browserLease(payload.db.pool, payload.secret, action, token, input.data, request)
    return result ? Response.json(result, { headers }) : new Response(null, { status: 204, headers })
  } catch (error) {
    const status = (error as { status?: number })?.status
    return reject(error instanceof SyntaxError ? 400 : status && [400, 401, 403, 409, 413, 415].includes(status) ? status : 503)
  }
}
