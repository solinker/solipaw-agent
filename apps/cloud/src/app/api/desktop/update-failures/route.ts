import { recordDesktopUpdateFailure } from '@/services/desktop-rollout'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  return recordDesktopUpdateFailure(request)
}
