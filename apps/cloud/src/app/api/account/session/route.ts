import { apiError, getAPIContext } from '../../../../services/api'

export async function GET(request: Request) {
  try {
    const { req } = await getAPIContext(request)
    return Response.json(
      { user: { id: req.user!.id } },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error) {
    return apiError(error)
  }
}
