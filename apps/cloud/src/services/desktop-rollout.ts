import { createHash } from 'node:crypto'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import {
  desktopPolicySchema, desktopReleaseTargets,
  desktopUpdateFailureSchema,
  desktopUpdateIdHeader,
  desktopUpdateIdSchema,
} from '@solipaw/contracts/desktop-release'
import { MIN_CLIENT_CONTRACT_VERSION } from '@solipaw/api/desktop/bridge'
import { relationID } from '../access/identity'
import { getAppPayload } from './app-payload'
import { desktopReleaseService, type DesktopOffer } from './desktop-releases'
import { AccountRequestError, readAccountRequest } from './account-request'

/**
 * 桌面客户端灰度发布。设置在后台“灰度发布”（globals/DesktopRollout），
 * 这里把它换算成一台设备能拿到的版本；按设备选版本的是 `DesktopReleaseService.offered`。
 */
export interface DesktopRolloutSettings {
  stable?: string
  candidate?: string
  /** 0–100 的整数。 */
  percent: number
}

/**
 * 灰度分组 0–99。同一个更新 ID 永远落在同一组，所以比例只增不减时已经升级的设备不会被移出，
 * 每次发版也是同一批设备先拿到，修复版正好先回到遇到问题的那批人。
 */
export function desktopRolloutGroup(updateId: string): number {
  return createHash('sha256').update(updateId.toLowerCase()).digest().readUInt32BE(0) % 100
}

/** `early`：这台设备在“优先更新的设备”里。没有更新 ID 的请求只拿稳定版本。 */
export function desktopOffer(settings: DesktopRolloutSettings, updateId: string | undefined, early: boolean): DesktopOffer {
  const stable = settings.stable
  if (!settings.candidate || !updateId) return { stable }
  return early || desktopRolloutGroup(updateId) < settings.percent ? { stable, candidate: settings.candidate } : { stable }
}

export type DesktopOffers = (updateId?: string) => Promise<DesktopOffer>

export const desktopOffers: DesktopOffers = async (updateId) => (await readRollout(updateId)).offer

async function readRollout(updateId?: string) {
  const payload = await getAppPayload()
  const doc = await payload.findGlobal({ slug: 'desktop-rollout', depth: 0, overrideAccess: true })
  const settings: DesktopRolloutSettings = {
    stable: doc.stableVersion || undefined,
    candidate: doc.candidateVersion || undefined,
    percent: doc.percent ?? 0,
  }
  const early = (doc.earlyDevices ?? []).map(relationID).filter((id) => id !== undefined).map(String)
  let isEarly = false
  if (settings.candidate && updateId && early.length) {
    const { rowCount } = await pool(payload).query(
      'SELECT 1 FROM devices WHERE update_id=$1 AND id=ANY($2::text[]) LIMIT 1', [updateId.toLowerCase(), early])
    isEarly = Boolean(rowCount)
  }
  return { offer: desktopOffer(settings, updateId, isEarly), minimumVersion: doc.minimumVersion || null }
}

// Admission and the offer must use the same settings snapshot. A catalog outage cannot lift the minimum.
export async function desktopPolicyResponse(request: Request) {
  const headers = { 'Cache-Control': 'no-store' }
  const query = new URL(request.url).searchParams
  const target = desktopReleaseTargets.find(t => t.platform === query.get('platform') && t.arch === query.get('arch'))
  if (!target) return new Response(null, { status: 400, headers })
  try {
    const { offer, minimumVersion } = await readRollout(requestUpdateId(request))
    let offeredVersion = null
    try {
      offeredVersion = (await desktopReleaseService.offered(target.id, offer))?.version ?? null
    } catch {
      console.warn('Desktop rollout: catalog unavailable during policy check')
    }
    return Response.json(desktopPolicySchema.parse({ minimumVersion, minimumContract: MIN_CLIENT_CONTRACT_VERSION, offeredVersion }), { headers })
  } catch {
    return new Response(null, { status: 503, headers })
  }
}

/** electron-updater 每次检查更新都带上的 `x-user-staging-id`；形状不对时当作没有。 */
export function requestUpdateId(request: Request): string | undefined {
  const parsed = desktopUpdateIdSchema.safeParse(request.headers.get(desktopUpdateIdHeader))
  return parsed.success ? parsed.data.toLowerCase() : undefined
}

const phases = { check: '检查', download: '下载', install: '安装' } as const
const noStore = { 'Cache-Control': 'no-store' }

/**
 * 客户端上报的更新失败。不需要登录：只改更新 ID 相同、已经登记过的设备，不新建记录；
 * 不管有没有对上都回 204，不暴露设备是否存在。
 */
export async function recordDesktopUpdateFailure(request: Request): Promise<Response> {
  let input: unknown
  try {
    input = await readAccountRequest(request, 8 * 1024)
  } catch (error) {
    return new Response(null, { status: error instanceof AccountRequestError ? error.status : 400, headers: noStore })
  }
  const failure = desktopUpdateFailureSchema.safeParse(input)
  if (!failure.success) return new Response(null, { status: 400, headers: noStore })
  const { updateId, phase, version, message } = failure.data
  const text = `${version ? `${version} ` : ''}${phases[phase]}：${message}`.slice(0, 500)
  try {
    await pool(await getAppPayload()).query(
      'UPDATE devices SET update_error=$2,update_error_at=clock_timestamp() WHERE update_id=$1', [updateId.toLowerCase(), text])
  } catch {
    return new Response(null, { status: 503, headers: noStore })
  }
  return new Response(null, { status: 204, headers: noStore })
}

function pool(payload: Awaited<ReturnType<typeof getAppPayload>>) {
  return (payload.db as unknown as PostgresAdapter).pool
}
