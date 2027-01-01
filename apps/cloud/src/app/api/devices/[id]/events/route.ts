import { openDeviceEvents } from '../../../../../services/device-events/stream'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return openDeviceEvents(request, (await context.params).id)
}
