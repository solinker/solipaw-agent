import { createHash } from 'node:crypto'
import { configFile, profiles, readPrivateEnv, safeValue } from '../private-config.mjs'
import { rootRun } from './ssh.mjs'
import { serverRoot } from './cloud.mjs'

/**
 * 服务器 runtime.env 里必须有、又只保存在本机的变量。每次部署前（`--cloud deploy` 与 sync）逐台核对：服务器缺少或为空的，
 * 从本机配置文件补上；服务器已有且与本机不同的，不覆盖，只提示。核对时服务器只回传每个值的 SHA-256，密钥不经过终端或
 * 日志；补写的值经 SSH 的 stdin 写入，不出现在命令行。本机文件缺少某个变量、服务器也没有时，部署在开始前就停止。
 *
 * 本机文件格式：`export KEY=value` 或 `KEY=value`，权限 600。
 */
export function runtimeSources(env = process.env) {
  return [
    {
      label: '阿里云验证码',
      role: 'captcha',
      file: env.SOLIPAW_CAPTCHA_ENV_FILE || configFile('captcha'),
      keys: profiles.captcha.keys,
    },
  ]
}

const keyPattern = /^[A-Z][A-Z0-9_]*$/
export const sha256 = (value) => createHash('sha256').update(value).digest('hex')

/**
 * 一台服务器要做的事。`local` 是本机的值，`remote` 是服务器每个变量的哈希（空字符串表示没有或为空）。
 * 返回 { add: [{ key, value, label }], differs: [key], missing: [{ key, label, file }] }：missing 非空时不能部署。
 */
export function runtimeEnvPlan(sources, local, remote) {
  const add = [], differs = [], missing = []
  for (const source of sources) {
    for (const key of source.keys) {
      const value = local[key] ?? ''
      const present = Boolean(remote[key])
      if (!present && !value) missing.push({ key, label: source.label, file: source.file })
      else if (!present) add.push({ key, value, label: source.label })
      else if (value && remote[key] !== sha256(value)) differs.push(key)
    }
  }
  return { add, differs, missing }
}

function readLocal(sources) {
  const values = {}
  for (const source of sources) {
    const parsed = readPrivateEnv(source.role, source.file)
    if (!parsed) continue
    for (const key of source.keys) {
      if (parsed[key] && !safeValue.test(parsed[key])) throw new Error(`${source.file} 的 ${key} 含有空白、引号、# 或 $，不能写进 runtime.env`)
      if (parsed[key] !== undefined) values[key] = parsed[key]
    }
  }
  return values
}

/** 服务器 runtime.env 里这些变量的值的 SHA-256（最后一次赋值；没有或为空时是空字符串）。 */
async function remoteHashes(server, keys) {
  for (const key of keys) if (!keyPattern.test(key)) throw new Error(`变量名不合法：${key}`)
  const command = [
    `f=${serverRoot}/runtime.env`,
    `for k in ${keys.join(' ')}; do`,
    `  v=$(sed -n "s/^$k=//p" "$f" | tail -n 1)`,
    `  if [ -n "$v" ]; then printf '%s=%s\\n' "$k" "$(printf '%s' "$v" | sha256sum | cut -d' ' -f1)"; else printf '%s=\\n' "$k"; fi`,
    'done',
  ].join('\n')
  const result = await rootRun(server.host, command, { timeout: 60_000 })
  const hashes = {}
  for (const line of result.stdout.split('\n')) {
    const match = /^([A-Z][A-Z0-9_]*)=([0-9a-f]{64})?$/.exec(line.trim())
    if (match) hashes[match[1]] = match[2] ?? ''
  }
  return hashes
}

/**
 * 部署前核对每台服务器的 runtime.env（只读）。有补不上的变量时抛错，服务器都没有变化。
 * 返回 Map(server.name → plan)，交给 releaseCloud 在切换前补写。
 */
export async function planRuntimeEnv(targets, log, sources = runtimeSources()) {
  const local = readLocal(sources)
  const keys = sources.flatMap((source) => source.keys)
  const plans = new Map()
  const blocked = []
  log('  服务器 runtime.env：')
  for (const server of targets) {
    const plan = runtimeEnvPlan(sources, local, await remoteHashes(server, keys))
    plans.set(server.name, plan)
    if (plan.missing.length)
      blocked.push(`${server.name} 缺少 ${plan.missing.map((item) => item.key).join('、')}，本机 ${[...new Set(plan.missing.map((item) => item.file))].join('、')} 里也没有`)
    const parts = []
    if (plan.add.length) parts.push(`部署时从本机补上 ${plan.add.map((item) => item.key).join('、')}`)
    if (plan.differs.length) parts.push(`⚠ ${plan.differs.join('、')} 与本机不同（保留服务器的值；要换就先在服务器上删掉这几行）`)
    log(`    ${server.name}：${parts.length ? parts.join('；') : '必需变量齐全'}`)
  }
  if (blocked.length) throw new Error(`部署前检查没有通过，服务器都没有变化：\n  ${blocked.join('\n  ')}`)
  return plans
}

/** 把缺少的变量追加到服务器的 runtime.env：复制一份追加后整体替换，权限保持 600。 */
export async function applyRuntimeEnv(server, plan, log) {
  if (!plan?.add.length) return
  const lines = plan.add.map((item) => {
    if (!keyPattern.test(item.key) || !safeValue.test(item.value)) throw new Error(`不能写进 runtime.env：${item.key}`)
    return `${item.key}=${item.value}`
  })
  const labels = [...new Set(plan.add.map((item) => item.label))].join('、')
  const input = `# ${new Date().toISOString().slice(0, 10)} 部署工具从本机补上（${labels}）\n${lines.join('\n')}\n`
  const file = `${serverRoot}/runtime.env`
  await rootRun(server.host, [
    'set -eu',
    'umask 077',
    `cp ${file} ${file}.next`,
    `[ -z "$(tail -c 1 ${file}.next)" ] || echo >> ${file}.next`,
    `cat >> ${file}.next`,
    `mv ${file}.next ${file}`,
  ].join('\n'), { input, timeout: 60_000 })
  log(`  runtime.env 已补上 ${plan.add.map((item) => item.key).join('、')}`)
}
