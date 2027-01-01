import { keyValues, rootScript, tail } from './ssh.mjs'

/**
 * 服务器现状：deploy/cloud/probe.sh 经 SSH 以 root 只读运行，这里解析它的输出并判断问题。status、doctor、sync、
 * rollback、部署前检查与 migrate-server 都用它，判断规则只在这里写一次。
 */

const releasePattern = /^(\d{8})-([0-9a-f]{12})$/

/** 发布名 <提交日期>-<12 位提交号> 里的提交号；不是这个格式时 undefined。 */
export function releaseCommit(name) {
  return releasePattern.exec(name ?? '')?.[2]
}

function container(value) {
  if (!value || value === 'absent') return { state: 'absent' }
  const [state, health, startedAt, image] = value.split('|')
  return { state, health: health || undefined, startedAt, image }
}

/** 把 probe.sh 的输出变成结构化的现状。 */
export function parseProbe(text) {
  const values = keyValues(text)
  const list = (prefix) => Object.keys(values).filter((key) => key.startsWith(`${prefix}.`))
    .sort((a, b) => Number(a.slice(prefix.length + 1)) - Number(b.slice(prefix.length + 1))).map((key) => values[key])
  const number = (key) => values[key] === undefined || values[key] === '' ? undefined : Number(values[key])
  const flag = (key) => values[key] === '1'
  const releases = list('releases').map((line) => {
    const [name, deployedAt, complete, build, schema, url, image] = line.split('|')
    return { name, deployedAt: Number(deployedAt), complete: complete === '1', build, schema, url, image }
  })
  const history = list('history').map((line) => {
    const [time, release, result, mode, previous, backup] = line.split('|')
    return { time, release, result, mode, previous, backup }
  })
  const [backupName, backupTime, backupSize] = (values.backup_last ?? '').split('|')
  return {
    probed: flag('probe'),
    os: values.os, arch: values.arch, now: number('now'), timezone: values.timezone,
    memoryAvailableMb: number('memory_available_mb'), swapMb: number('swap_mb'),
    diskFreeMb: number('disk_free_mb'), dockerFreeMb: number('docker_free_mb'),
    docker: values.docker || undefined, compose: values.compose, composeWait: flag('compose_wait'),
    tools: Object.fromEntries(Object.keys(values).filter((key) => key.startsWith('tool_')).map((key) => [key.slice(5), flag(key)])),
    movedTo: values.moved_to || undefined,
    provisioned: flag('root') && flag('env'), runtime: flag('runtime'), serverUrl: values.server_url?.replace(/\/$/, '') || undefined,
    secret: values.secret || undefined, port: number('port'),
    release: values.release || undefined, releases, history,
    db: container(values.db), web: container(values.web), databaseMb: number('database_mb'), schema: values.schema || undefined,
    webNetwork: flag('web_network'), liveBuild: values.live_build || undefined, liveContract: number('live_contract'),
    lock: values.lock, deploying: values.deploying || undefined, deployLog: values.deploy_log || undefined,
    backupCount: number('backup_count') ?? 0,
    backup: backupName ? { name: backupName, time: Number(backupTime), size: Number(backupSize) } : undefined,
    verify: values.verify_time ? {
      time: Number(values.verify_time), archive: values.verify_archive, ok: values.verify_ok === '1',
      tables: Number(values.verify_tables), users: values.verify_users, schema: values.verify_schema,
    } : undefined,
    units: {
      backup: values.unit_solinker_backup_timer, verify: values.unit_solinker_backup_verify_timer,
      egress: values.unit_solinker_egress_service, nginx: values.unit_nginx_service, certbot: values.unit_certbot_timer,
    },
    egressRules: number('egress_rules'),
    site: values.site_domain ? { domain: values.site_domain } : undefined,
    certEnd: number('cert_end'), certIssuer: values.cert_issuer || undefined, siteHttps: values.site_https === undefined ? undefined : flag('site_https'), sshPassword: values.ssh_password, ufw: values.ufw,
  }
}

/** 运行 probe.sh；连不上时 reachable 为 false 并带上原因。 */
export async function probe(server) {
  const result = await rootScript(server.host, 'deploy/cloud/probe.sh', [], { timeout: 90_000 })
  const state = parseProbe(result.stdout)
  if (!state.probed) return { reachable: false, error: `SSH ${server.host} 失败${tail(result, 3)}` }
  return { reachable: true, ...state }
}

export const hours = (seconds) => seconds / 3600

/** 当前运行的发布：名字、提交号、构建标识。 */
export function running(state) {
  const release = state.releases?.find((item) => item.name === state.release)
  return { name: state.release, commit: releaseCommit(state.release), build: release?.build, schema: release?.schema, release }
}

/**
 * 判断一台服务器的问题。problems 会挡住部署（除非 `deploying` 时只算提示），warnings 只提示。
 * `head` 是本机 HEAD 的 12 位提交号，用来说是否落后。
 */
export function assess(server, state, { head } = {}) {
  const problems = [], warnings = [], notes = []
  if (!state.reachable) return { problems: [state.error ?? 'SSH 连不上'], warnings, notes, deployable: false }
  if (state.movedTo) problems.push(`站点已迁到 ${state.movedTo}，这台不再部署：在本机服务器清单里把 ${server.name} 移到 retired`)
  const platformArch = server.platform?.replace('linux/', '')
  if (platformArch && state.arch && state.arch !== platformArch)
    problems.push(`服务器是 ${state.arch}，清单写的是 ${server.platform}`)
  if (!state.docker) problems.push('没有可用的 Docker：先 pnpm run deploy provision')
  else if (!state.composeWait) problems.push(`Docker Compose ${state.compose} 太旧，需要 2.17 以上`)
  if (!state.provisioned) problems.push('还没有初始化 /opt/solinker：先 pnpm run deploy provision')
  if (!state.runtime) problems.push('没有 /opt/solinker/runtime.env（换服务器用 migrate-server 复制，全新部署按 runtime.env.example 创建）')
  else if (!state.secret) problems.push('runtime.env 没有 PAYLOAD_SECRET')
  if (state.runtime && server.url && state.serverUrl !== server.url)
    problems.push(`runtime.env 的 NEXT_PUBLIC_SERVER_URL 是 ${state.serverUrl ?? '（空）'}，清单是 ${server.url}`)
  for (const tool of ['rsync', 'curl', 'flock']) if (state.tools?.[tool] === false) problems.push(`服务器没有 ${tool}：先 provision`)
  if (state.deploying || state.lock === 'busy') warnings.push(`正在部署或备份（${state.deploying ?? '锁被占用'}）`)

  const current = running(state)
  if (!state.release) notes.push('还没有部署过')
  else {
    if (state.web.state !== 'running') problems.push(`web 容器${state.web.state === 'absent' ? '不存在' : `是 ${state.web.state}`}`)
    else if (state.web.health && state.web.health !== 'healthy') problems.push(`web 健康检查：${state.web.health}`)
    if (state.db.state !== 'running') problems.push(`数据库容器${state.db.state === 'absent' ? '不存在' : `是 ${state.db.state}`}`)
    if (state.web.state === 'running' && current.build && state.liveBuild !== current.build)
      problems.push(`本机端口返回的构建是 ${state.liveBuild ?? '无响应'}，发布 ${state.release} 是 ${current.build}`)
    if (head && current.commit && current.commit !== head) notes.push(`落后于本机 HEAD（运行 ${current.commit.slice(0, 9)}，HEAD ${head.slice(0, 9)}）`)
  }
  const free = Math.min(state.diskFreeMb ?? Infinity, state.dockerFreeMb ?? Infinity)
  const needed = (state.databaseMb ?? 0) + 1024
  if (free < needed) problems.push(`磁盘只剩 ${free} MB，部署的演练与备份需要约 ${needed} MB`)
  else if (free < needed + 4096) warnings.push(`磁盘只剩 ${free} MB`)

  if (state.release) {
    if (state.units.backup !== 'active') warnings.push('每日备份没有启用：再运行一次 provision')
    if (!state.backup) warnings.push('还没有备份')
    else if (hours(state.now - state.backup.time) > 36) warnings.push(`最新备份已是 ${Math.round(hours(state.now - state.backup.time))} 小时前`)
    if (state.units.verify !== 'active') warnings.push('每周备份校验没有启用：再运行一次 provision')
    if (state.verify && !state.verify.ok) problems.push(`最近一次备份校验失败（${state.verify.archive}）`)
    else if (!state.verify) warnings.push('备份还没有校验过：pnpm run deploy backup verify')
    else if (hours(state.now - state.verify.time) > 24 * 9) warnings.push(`备份校验已是 ${Math.round(hours(state.now - state.verify.time) / 24)} 天前`)
    if (state.units.egress !== 'active' || !state.egressRules) warnings.push('Cloud 出站限制没有加载：再运行一次 provision')
  }
  if (state.units.nginx !== 'active') (state.release ? problems : warnings).push('Nginx 没有运行')
  if (state.site && server.domain && state.site.domain !== server.domain)
    problems.push(`Nginx 站点是 ${state.site.domain}，清单是 ${server.domain}`)
  if (server.url?.startsWith('https://')) {
    if (!state.certEnd) (state.release ? problems : warnings).push('没有证书：域名解析到这台后 provision --issue-cert，或由 migrate-server 复制')
    else {
      const days = (state.certEnd - state.now) / 86400
      const renewal = /Let's Encrypt/i.test(state.certIssuer ?? '') ? `certbot.timer：${state.units.certbot ?? '未知'}` : `签发者 ${state.certIssuer ?? '未知'}，要手动换`
      if (days < 3) problems.push(`证书 ${Math.floor(days)} 天后到期（${renewal}）`)
      else if (days < 20) warnings.push(`证书 ${Math.floor(days)} 天后到期（${renewal}）`)
    }
  }
  if (state.sshPassword === 'yes') warnings.push('SSH 还允许密码登录')
  return { problems, warnings, notes, deployable: problems.length === 0 }
}

export function formatAge(seconds) {
  if (seconds === undefined || Number.isNaN(seconds)) return '—'
  if (seconds < 3600) return `${Math.max(0, Math.round(seconds / 60))} 分钟前`
  if (seconds < 86400 * 2) return `${Math.round(seconds / 3600)} 小时前`
  return `${Math.round(seconds / 86400)} 天前`
}

/**
 * 回滚目标：默认是部署历史里当前发布之前最近一次成功部署、而且发布目录还在且完整的那个；历史里没有时取发布目录
 * 按部署时间排的下一个。`to` 指定时核对它存在且完整。
 */
export function rollbackTarget(state, to) {
  const available = new Map(state.releases.filter((release) => release.complete).map((release) => [release.name, release]))
  if (to) {
    if (to === state.release) throw new Error(`${to} 就是正在运行的发布`)
    if (!available.has(to)) throw new Error(`服务器上没有完整的发布 ${to}；有：${[...available.keys()].join('、') || '无'}`)
    return available.get(to)
  }
  for (const entry of [...state.history].reverse())
    if (entry.result === 'ok' && entry.release !== state.release && available.has(entry.release)) return available.get(entry.release)
  const next = state.releases.find((release) => release.complete && release.name !== state.release)
  if (!next) throw new Error('服务器上没有可以回去的发布')
  return next
}
