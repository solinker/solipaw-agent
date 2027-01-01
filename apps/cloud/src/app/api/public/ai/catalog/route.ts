import { getAppPayload } from '@/services/app-payload'
import { publicAiCatalog } from '@/services/ai-catalog'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    return await publicAiCatalog((await getAppPayload()).db.pool, request)
  } catch {
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
