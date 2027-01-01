import { desktopUpdateResponse, type DesktopUpdateParams } from '@/services/desktop-release-http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request, context: { params: Promise<DesktopUpdateParams> }) {
  return desktopUpdateResponse(request, await context.params)
}

export const HEAD = GET
