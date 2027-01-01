import { MIN_CLIENT_CONTRACT_VERSION } from '@solipaw/api/desktop/bridge'
import { appBuildId } from '@/lib/app-build'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** 线上版本：页面比对自己的构建标识，判断是不是旧版本（`_lib/web-update.ts`）。不需要登录，每次都查，不缓存。 */
export function GET() {
  return Response.json(
    { build: appBuildId(), contract: MIN_CLIENT_CONTRACT_VERSION },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
