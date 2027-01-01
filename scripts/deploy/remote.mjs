/* global fetch, AbortSignal */
import { meetsExpectation, updateIdWhere, verificationCases } from './plan.mjs'
import { localTargets } from '../../apps/electron/scripts/release.mjs'
import { asRoot, ssh } from './ssh.mjs'

/** 服务器上的发布目录与 compose 项目（deploy/cloud/deploy.sh 同样在这里执行一次性容器）。 */
const serverRoot = '/opt/solinker'

export class RolloutUnavailableError extends Error {}

export async function sshReachable(host) {
  return (await ssh(host, 'true', { timeout: 30_000 })).ok
}

/**
 * 在服务器的一次性 web 容器里运行 apps/cloud/scripts/desktop-rollout.ts。不用 exec 进正在服务的容器：它有 2G 内存上限，
 * 再起一个 Payload 可能挤掉线上进程。参数只有 get/set 与 base64，不需要转义。
 */
async function rolloutCommand(host, args, write) {
  const command = `cd ${serverRoot} && docker compose run --rm -T --no-deps web ` +
    `node --import tsx scripts/desktop-rollout.ts ${args.join(' ')}`
  const result = await ssh(host, asRoot(host, command), { timeout: 300_000 })
  write?.(`$ ssh ${host} desktop-rollout.ts ${args[0]}\n${result.stdout}${result.stderr}\n`)
  const output = `${result.stdout}\n${result.stderr}`
  const value = /^ROLLOUT_RESULT=(.*)$/m.exec(result.stdout)
  if (value && result.ok) return JSON.parse(value[1])
  const failure = /^ROLLOUT_ERROR=(.*)$/m.exec(result.stdout)
  if (failure) throw new Error(`灰度设置失败：${JSON.parse(failure[1])}`)
  if (/desktop-rollout\.ts/.test(output) && /Cannot find module|ERR_MODULE_NOT_FOUND/.test(output))
    throw new RolloutUnavailableError('服务器上的 Cloud 还没有灰度脚本（scripts/desktop-rollout.ts），先发布一次 Cloud')
  const tail = output.trim().split('\n').slice(-5).join('\n')
  throw new Error(`读写服务器上的灰度设置失败${tail ? `：\n${tail}` : ''}`)
}

export function readRollout(host, write) {
  return rolloutCommand(host, ['get'], write)
}

export function writeRollout(host, patch, write) {
  return rolloutCommand(host, ['set', Buffer.from(JSON.stringify(patch)).toString('base64')], write)
}

async function offeredVersion(webURL, targetId, updateId) {
  const target = localTargets[targetId]
  const url = `${webURL}/api/desktop/updates/${target.platform}/${target.arch}/${target.manifest}`
  const response = await fetch(url, { headers: { 'x-user-staging-id': updateId }, signal: AbortSignal.timeout(20_000) })
  if (!response.ok) return `HTTP ${response.status}`
  return /^version:\s*['"]?([^'"\s]+)/m.exec(await response.text())?.[1] ?? '无版本'
}

/**
 * 用灰度内、灰度外各一个随机更新 ID 请求线上更新清单，核对每个平台拿到的版本。发布目录有一分钟缓存，
 * 不符合时每 15 秒重试，最多约两分钟。返回每一项的结果。
 */
export async function verifyOffers(webURL, state, log, { attempts = 9, delayMs = 15_000 } = {}) {
  const cases = verificationCases(state, state.targets ?? {})
  if (!cases.length) return []
  // verificationCases 只在比例大于 0 时有灰度内的项、小于 100 时有灰度外的项。
  const inside = state.percent > 0 ? updateIdWhere((group) => group < state.percent) : undefined
  const outside = state.percent < 100 ? updateIdWhere((group) => group >= state.percent) : undefined
  let results
  for (let attempt = 1; attempt <= attempts; attempt++) {
    results = await Promise.all(cases.map(async (item) => {
      const version = await offeredVersion(webURL, item.targetId, item.inside ? inside : outside).catch((error) => error.message)
      return { ...item, version, ok: meetsExpectation(version, item.expect) }
    }))
    if (results.every(({ ok }) => ok) || attempt === attempts) break
    log(`  更新清单还没全部生效（发布目录有一分钟缓存），${delayMs / 1000} 秒后重试…`)
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  }
  return results
}
