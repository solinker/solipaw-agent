import { createHash, randomUUID } from 'node:crypto'

/**
 * `pnpm run deploy` 里不碰网络与文件的部分：版本号、灰度改动的换算与校验、发布后的核对规则。
 * 灰度规则与 apps/cloud/src/globals/DesktopRollout.ts 一致；这里先查一遍是为了在构建前就发现，服务器保存时还会再查。
 */

const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/

export function isVersion(value) {
  return typeof value === 'string' && versionPattern.test(value)
}

export function compareVersions(left, right) {
  const a = left.split('.').map(BigInt), b = right.split('.').map(BigInt)
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1
  return 0
}

/** `--rollout` 的取值：0–100 的数字是灰度比例，其余是 early、full、none、withdraw。 */
export function parseRolloutAction(value) {
  if (/^\d+$/.test(value)) {
    const percent = Number(value)
    if (percent < 1 || percent > 100) throw new Error('--rollout 的比例为 1 到 100；只给优先设备用 early')
    return { kind: 'percent', percent }
  }
  if (['early', 'full', 'none', 'withdraw'].includes(value)) return { kind: value }
  throw new Error(`--rollout 只能是 1–100 的比例或 early、full、none、withdraw，收到 ${value}`)
}

/** `--minimum`：keep 不改、none 清除、或一个版本号。 */
export function parseMinimum(value) {
  if (value === undefined || value === 'keep') return undefined
  if (value === 'none') return null
  if (!isVersion(value)) throw new Error(`--minimum 只能是 keep、none 或版本号，收到 ${value}`)
  return value
}

/** 一次灰度操作要写进后台“灰度发布”的字段；不需要写时返回 null。`minimum`：undefined 不改，null 清除。 */
export function rolloutPatch(action, version, minimum) {
  const patch = {
    percent: action.kind === 'percent' ? { candidateVersion: version, percent: action.percent } : null,
    early: { candidateVersion: version, percent: 0 },
    full: { stableVersion: version, candidateVersion: null, percent: 0 },
    withdraw: { candidateVersion: null, percent: 0 },
    none: {},
  }[action.kind]
  if (!patch) throw new Error(`未知的灰度操作 ${action.kind}`)
  const result = minimum === undefined ? { ...patch } : { ...patch, minimumVersion: minimum }
  return Object.keys(result).length ? result : null
}

/** 合并后的设置（与服务器 ROLLOUT_RESULT 同形）。 */
export function applyPatch(current, patch) {
  if (!patch) return current
  const pick = (field, key) => (field in patch ? patch[field] : current[key])
  return {
    ...current,
    stable: pick('stableVersion', 'stable'),
    candidate: pick('candidateVersion', 'candidate'),
    percent: pick('percent', 'percent'),
    minimum: pick('minimumVersion', 'minimum'),
  }
}

/** 本地先按后台的规则查一遍；返回问题列表，空数组表示可以保存。 */
export function rolloutProblems(current, patch) {
  if (!patch) return []
  const next = applyPatch(current, patch)
  const problems = []
  if (next.candidate && !next.stable) problems.push('设置灰度版本前先要有稳定版本')
  if (next.candidate && next.stable && compareVersions(next.candidate, next.stable) <= 0)
    problems.push(`灰度版本 ${next.candidate} 必须高于稳定版本 ${next.stable}`)
  if (next.stable && current.stable && compareVersions(next.stable, current.stable) < 0)
    problems.push(`稳定版本不能从 ${current.stable} 降到 ${next.stable}（客户端不允许降级）`)
  if (next.minimum && !next.stable) problems.push('设置最低可用版本前先要有稳定版本')
  if (next.minimum && next.stable && compareVersions(next.minimum, next.stable) > 0)
    problems.push(`最低可用版本 ${next.minimum} 不能高于稳定版本 ${next.stable}`)
  return problems
}

export function describeRollout(state) {
  if (!state) return '读不到'
  const parts = [`稳定 ${state.stable ?? '未设置'}`]
  if (state.candidate) parts.push(`灰度 ${state.candidate} @ ${state.percent}%`)
  if (state.minimum) parts.push(`最低可用 ${state.minimum}`)
  if (state.earlyDevices) parts.push(`优先设备 ${state.earlyDevices} 台`)
  return parts.join(' · ')
}

export function describeAction(action, version) {
  return {
    percent: () => `灰度 ${version} @ ${action.percent}%`,
    early: () => `灰度 ${version}，只给优先设备（比例 0）`,
    full: () => `全量 ${version}（设为稳定版本，清空灰度）`,
    withdraw: () => '撤下灰度版本',
    none: () => '不改放量',
  }[action.kind]()
}

/** 与 apps/cloud/src/services/desktop-rollout.ts 的 desktopRolloutGroup 相同：更新 ID 的 SHA-256 前 4 字节取模 100。 */
export function rolloutGroup(updateId) {
  return createHash('sha256').update(updateId.toLowerCase()).digest().readUInt32BE(0) % 100
}

/** 找一个落在指定分组范围内的随机更新 ID，用来扮演灰度内或灰度外的设备。 */
export function updateIdWhere(predicate, random = randomUUID) {
  for (let tries = 0; tries < 10_000; tries++) {
    const id = random()
    if (predicate(rolloutGroup(id))) return id
  }
  throw new Error('找不到符合分组的更新 ID')
}

/**
 * 发布后的核对：灰度内的设备在灰度版本发布的平台上拿到灰度版本，灰度外的设备不高于稳定版本；没有灰度时稳定版本
 * 发布的平台拿到稳定版本。`targets`：{ stable, candidate } 各自发布了哪些平台。返回 [{ group, targetId, expect }]。
 */
export function verificationCases(state, targets) {
  const cases = []
  if (state.candidate && targets.candidate?.length) {
    if (state.percent > 0)
      for (const targetId of targets.candidate) cases.push({ inside: true, targetId, expect: { exactly: state.candidate } })
    if (state.percent < 100 && state.stable)
      for (const targetId of targets.candidate) cases.push({ inside: false, targetId, expect: { atMost: state.stable } })
  } else if (state.stable) {
    for (const targetId of targets.stable ?? []) cases.push({ inside: false, targetId, expect: { exactly: state.stable } })
  }
  return cases
}

export function meetsExpectation(version, expect) {
  if (!isVersion(version)) return false
  return expect.exactly ? version === expect.exactly : compareVersions(version, expect.atMost) <= 0
}

/** 版本号的候选：patch、minor、major 与沿用当前版本。 */
export function versionChoices(current, bump) {
  return [
    { value: 'patch', version: bump(current, 'patch') },
    { value: 'minor', version: bump(current, 'minor') },
    { value: 'major', version: bump(current, 'major') },
    { value: 'current', version: current },
  ]
}
