// 由发布 CLI 通过 SSH 调用。读取不修改配置，写入通过 Payload 校验已发布的 GitHub 附件。
import { z } from 'zod'
import { desktopReleaseVersionSchema } from '@solipaw/contracts/desktop-release'
import { getAppPayload } from '../src/services/app-payload'
import { desktopReleaseService } from '../src/services/desktop-releases'

const version = desktopReleaseVersionSchema
const patchSchema = z.strictObject({
  stableVersion: version.optional(),
  candidateVersion: version.nullable().optional(),
  percent: z.number().int().min(0).max(100).optional(),
  minimumVersion: version.nullable().optional(),
})

const [command, argument] = process.argv.slice(2)
let payload: Awaited<ReturnType<typeof getAppPayload>> | undefined
try {
  if (command !== 'get' && command !== 'set') throw new Error('用法：desktop-rollout.ts get | set <base64 JSON>')
  payload = await getAppPayload()
  if (command === 'set') {
    if (!argument) throw new Error('set 需要 base64 编码的 JSON')
    const patch = patchSchema.parse(JSON.parse(Buffer.from(argument, 'base64').toString('utf8')))
    await payload.updateGlobal({ slug: 'desktop-rollout', data: patch, depth: 0, overrideAccess: true })
  }
  const doc = await payload.findGlobal({ slug: 'desktop-rollout', depth: 0, overrideAccess: true })
  const latest = command === 'get' ? await desktopReleaseService.latest() : null
  // 各版本发布了哪些平台，本机发布后按它核对每个平台的更新清单。
  const targetsOf = async (value?: string | null) =>
    command === 'set' && value ? (await desktopReleaseService.version(value)).targets.map(({ id }) => id) : []
  console.log(`ROLLOUT_RESULT=${JSON.stringify({
    stable: doc.stableVersion || null,
    candidate: doc.candidateVersion || null,
    percent: doc.percent ?? 0,
    minimum: doc.minimumVersion || null,
    earlyDevices: (doc.earlyDevices ?? []).length,
    latest: latest?.version ?? null,
    targets: { stable: await targetsOf(doc.stableVersion), candidate: await targetsOf(doc.candidateVersion) },
  })}`)
} catch (error) {
  const message = error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : String(error)
  console.log(`ROLLOUT_ERROR=${JSON.stringify(message)}`)
  process.exitCode = 1
} finally {
  await payload?.destroy()
  process.exit()
}
