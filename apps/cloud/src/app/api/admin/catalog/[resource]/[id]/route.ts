import { apiError, checkSameOrigin, getAdminAPIContext } from '@/services/api'
import { deleteOperationsRecord } from '@/services/operations-delete'

async function handle(request: Request, { params }: { params: Promise<{ resource: string; id: string }> }) {
  try {
    const remove = request.method === 'DELETE'
    if (remove) checkSameOrigin(request)
    const { req } = await getAdminAPIContext(request)
    const { resource, id } = await params
    const result = await deleteOperationsRecord(req, resource, id, remove)
    const headers = { 'Cache-Control': 'no-store' }
    if (remove && !result.allowed) return Response.json({ error: result.reason }, { status: 409, headers })
    return Response.json(result, { headers })
  } catch (error) { return apiError(error) }
}
export const GET = handle
export const DELETE = handle
