import { lookup } from 'node:dns/promises'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { capture, repository } from './io.mjs'
import { assess, formatAge, probe, rollbackTarget, running } from './probe.mjs'
import { describeServer } from './servers.mjs'
import { asRoot, hostAddress, keyValues, quote, rootRun, rootScript, ssh, sshOptions, tail } from './ssh.mjs'
import {
  buildRelease, deletesAccepted, inspect, planRelease, publicBuild, runDeploy, serverRoot, shipRelease,
  verifyServed,
} from './cloud.mjs'

/** pnpm run deploy 的运维子命令：status、rollback、logs、backup、provision、migrate-server。 */

const backupDirectory = '/var/backups/solinker'

function megabytes(bytes) {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`
}

// ── status

/** 每台服务器一行概况，再列出问题、提示与最近的部署记录。返回是否全部没有问题。 */
export async function status(targets, { head, log, json = false, history = 3 }) {
  const inspected = await inspect(targets, { head })
  if (json) {
    console.log(JSON.stringify(targets.map((server) => ({ server, ...inspected.get(server.name) })), null, 2))
    return targets.every((server) => inspected.get(server.name).verdict.problems.length === 0)
  }
  const rows = targets.map((server) => {
    const { state, verdict } = inspected.get(server.name)
    if (!state.reachable) return [server.name, server.role, '连不上', '', '', '', '', '✗']
    const now = running(state)
    const web = state.web.state === 'running' ? state.web.health ?? 'running' : state.web.state
    const sync = !now.commit ? '' : now.commit === head ? '= HEAD' : '落后'
    const backup = state.backup ? formatAge(state.now - state.backup.time) : '无'
    const verified = state.verify ? `${state.verify.ok ? '✓' : '✗'} ${formatAge(state.now - state.verify.time)}` : '未校验'
    const cert = state.certEnd ? `${Math.floor((state.certEnd - state.now) / 86400)} 天` : server.url?.startsWith('https') ? '无' : 'HTTP'
    const mark = verdict.problems.length ? `✗ ${verdict.problems.length}` : verdict.warnings.length ? `⚠ ${verdict.warnings.length}` : '✓'
    return [server.name, server.role, now.name ?? '未部署', sync, web, backup, verified, cert, mark]
  })
  const header = ['服务器', '角色', '运行的发布', '', 'web', '最新备份', '备份校验', '证书', '']
  const width = (index) => Math.max(...[header, ...rows].map((row) => displayWidth(row[index] ?? '')))
  const line = (row) => row.map((cell, index) => pad(cell ?? '', width(index))).join('  ').trimEnd()
  log(`\n本机 HEAD ${head}\n`)
  log(line(header))
  for (const row of rows) log(line(row))
  for (const server of targets) {
    const { state, verdict } = inspected.get(server.name)
    const items = [...verdict.problems.map((text) => `✗ ${text}`), ...verdict.warnings.map((text) => `⚠ ${text}`),
      ...verdict.notes.map((text) => `· ${text}`)]
    const entries = (state.history ?? []).slice(-history)
    if (!items.length && !entries.length) continue
    log(`\n${describeServer(server)}${state.reachable ? `  ${state.os ?? ''} ${state.arch ?? ''}，磁盘剩 ${state.diskFreeMb} MB，数据库 ${state.databaseMb ?? '—'} MB` : ''}`)
    for (const item of items) log(`  ${item}`)
    for (const entry of entries)
      log(`  ${entry.time}  ${entry.result === 'ok' ? '部署' : '失败'} ${entry.release}（${entry.mode}，之前 ${entry.previous}）`)
  }
  return targets.every((server) => inspected.get(server.name).verdict.problems.length === 0)
}

function displayWidth(text) {
  let width = 0
  for (const char of String(text)) width += /[ᄀ-￿]/.test(char) && !/[✓✗⚠·—]/.test(char) ? 2 : 1
  return width
}

function pad(text, width) {
  return `${text}${' '.repeat(Math.max(0, width - displayWidth(text)))}`
}

/** 本机的前提：构建与上传要用的命令。返回问题列表。 */
export async function localProblems({ cloud = true } = {}) {
  const problems = []
  for (const [command, args] of [['ssh', ['-V']], ['rsync', ['--version']], ['curl', ['--version']], ['git', ['--version']]])
    if (!(await capture(command, args, { allowFailure: true })).ok) problems.push(`本机没有 ${command}`)
  if (cloud) {
    if (!(await capture('docker', ['info'], { allowFailure: true, timeout: 30_000 })).ok) problems.push('Docker 没有运行：Cloud 构建需要 Docker')
    else if (!(await capture('docker', ['buildx', 'version'], { allowFailure: true })).ok) problems.push('Docker 没有 buildx')
  }
  return problems
}

// ── rollback

/** 回到服务器上的另一个发布：执行那个发布自己的 deploy.sh（它会拒绝不能在当前库上运行的旧发布）。 */
export async function rollback(server, { to, accept = [], out, confirm, choose }) {
  const { log } = out
  const state = await probe(server)
  if (!state.reachable) throw new Error(state.error)
  if (!state.release) throw new Error(`${server.name} 还没有部署过`)
  if (state.movedTo) throw new Error(`${server.name} 的站点已迁到 ${state.movedTo}，不再部署`)
  let target = rollbackTarget(state, to)
  if (!to && choose) {
    const name = await choose(state.releases.filter((release) => release.complete && release.name !== state.release), target.name)
    target = rollbackTarget(state, name)
  }
  log(`\n${describeServer(server)}：${state.release} → ${target.name}`)
  log('部署计划（只读）：')
  const plan = await planRelease(server, target.name)
  log(plan.text.replace(/^/gm, '  '))
  if (!plan.ok) throw new Error('计划没有通过，服务器没有变化（较旧的发布不能在当前库上运行时，见 deploy/cloud/README.md“回滚”）')
  if (plan.deletes.length && !deletesAccepted(plan.deletes, accept))
    throw new Error(`回到 ${target.name} 要执行会删除数据的迁移（${plan.deletes.join(',')}）：确认后加 --accept-deletes=${plan.deletes.join(',')}`)
  if (!await confirm(`把 ${server.name} 切到 ${target.name}？`)) throw new Error('已取消')
  await runDeploy(server, target.name, plan.deletes, out)
  if (target.build) {
    const served = await verifyServed(server, target.build)
    if (!served.ok) throw new Error(`已切换，但从公网入口核对失败：${served.detail}`)
    log(`✓ ${server.url} 服务构建 ${target.build}${served.untrusted ? '（源站证书不受公共信任，已按构建核对）' : ''}`)
  }
}

// ── logs

export async function logs(server, { source = 'deploy', lines = 200, follow = false, out }) {
  const n = Number(lines) || 200
  const tailFlag = follow ? ' -f' : ''
  const commands = {
    deploy: `f=$(ls -t ${serverRoot}/logs/deploy-*.log 2> /dev/null | head -n 1); [ -n "$f" ] || { echo '还没有部署日志'; exit 0; }; ` +
      `echo "== $f（结果：$(cat "$f.status" 2> /dev/null || echo 进行中)）"; tail -n ${n}${tailFlag} "$f"`,
    web: `id=$(docker ps -aq --filter label=com.docker.compose.project=solinker-production --filter label=com.docker.compose.service=web | head -n 1); ` +
      `[ -n "$id" ] || { echo 'web 容器不存在'; exit 0; }; docker logs --tail ${n}${tailFlag} "$id" 2>&1`,
    db: `id=$(docker ps -aq --filter label=com.docker.compose.project=solinker-production --filter label=com.docker.compose.service=db | head -n 1); ` +
      `[ -n "$id" ] || { echo '数据库容器不存在'; exit 0; }; docker logs --tail ${n}${tailFlag} "$id" 2>&1`,
    nginx: `tail -n ${n}${tailFlag} /var/log/nginx/solinker-error.log`,
    backup: `journalctl --no-pager -n ${n}${tailFlag} -u solinker-backup.service -u solinker-backup-verify.service -u solinker-egress.service`,
    history: `cat ${serverRoot}/history.log 2> /dev/null | tail -n ${n} | tr '\\t' ' ' || echo '还没有部署记录'`,
  }
  if (!commands[source]) throw new Error(`日志来源只能是 ${Object.keys(commands).join('、')}`)
  const result = await ssh(server.host, asRoot(server.host, commands[source]), {
    onOutput: (text) => { process.stdout.write(text); out.write(text) },
  })
  if (!result.ok && result.code !== 130) throw new Error(`读取日志失败${tail(result, 3)}`)
}

// ── backup

async function listBackups(host, directory = backupDirectory) {
  const result = await rootRun(host, `cd ${quote(directory)} 2> /dev/null && for f in solinker-*.dump migrated-*.dump; do ` +
    '[ -f "$f" ] && echo "$f|$(stat -c %s "$f")|$(stat -c %Y "$f")"; done; true', { allowFailure: true })
  return result.stdout.split('\n').filter(Boolean).map((line) => {
    const [name, size, time] = line.split('|')
    return { name, size: Number(size), time: Number(time) }
  }).sort((a, b) => b.time - a.time)
}

export async function backup(action, server, { archive, to, keepDays = 30, out, resolveDestination }) {
  const { log } = out
  const host = server.host
  if (action === 'list') {
    const items = await listBackups(host)
    const now = Math.floor(Date.now() / 1000)
    if (!items.length) log('没有备份')
    for (const item of items) log(`  ${item.name}  ${megabytes(item.size).padStart(8)}  ${formatAge(now - item.time)}`)
    const verified = await rootRun(host, `cat ${backupDirectory}/.verified 2> /dev/null`, { allowFailure: true })
    const values = keyValues(verified.stdout)
    log(values.time ? `最近校验：${values.archive} ${values.ok === '1' ? '✓ 可以恢复' : '✗ 恢复失败'}（${values.tables} 张表，` +
      `${values.users} 个用户，结构 ${values.schema}，${formatAge(now - Number(values.time))}）` : '还没有校验过')
    return
  }
  if (action === 'now') {
    log(`${server.name}：备份 …`)
    const result = await rootRun(host, `sh ${serverRoot}/backup.sh`, { timeout: 3_600_000 })
    log(`已备份：${result.stdout.trim().split('\n').at(-1)}`)
    return
  }
  if (action === 'verify') {
    log(`${server.name}：把${archive ? ` ${archive}` : '最新的备份'}恢复到临时库验证（不碰生产库）…`)
    const result = await rootScript(host, 'deploy/cloud/verify-backup.sh', archive ? [path.posix.join(backupDirectory, archive)] : [],
      { timeout: 3_600_000, onOutput: (text) => { process.stdout.write(text.replace(/^/gm, '  ')); out.write(text) } })
    if (!result.ok) throw new Error('备份校验没有通过')
    log('✓ 备份可以恢复')
    return
  }
  if (action === 'copy') {
    if (!to) throw new Error('backup copy 需要 --to <服务器名|user@host|本机目录>')
    const destination = resolveDestination(to)
    const items = (await listBackups(host)).filter((item) => !archive || item.name === archive)
    if (!items.length) throw new Error('没有要复制的备份')
    if (destination.local) await copyToLocal(server, items, destination.local, keepDays, log)
    else await copyToServer(server, items, destination.server, keepDays, log)
    return
  }
  throw new Error(`backup 的动作只能是 list、now、verify、copy，收到 ${action}`)
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex'))).on('error', reject)
  })
}

async function remoteSha256(host, file) {
  return (await rootRun(host, `sha256sum ${quote(file)}`)).stdout.slice(0, 64)
}

/** 复制到本机目录（异地保存）：只复制目的地还没有的，逐个核对 SHA-256；超过 keepDays 天的旧副本删除。 */
async function copyToLocal(server, items, directory, keepDays, log) {
  const target = path.resolve(directory, server.name)
  await mkdir(target, { recursive: true, mode: 0o700 })
  const present = new Set(await readdir(target))
  for (const item of items) {
    if (present.has(item.name)) continue
    log(`  ${item.name}（${megabytes(item.size)}）→ ${target}`)
    const partial = path.join(target, `.${item.name}.partial`)
    await capture('bash', ['-c', 'set -eo pipefail; out=$1; host=$2; remote=$3; shift 3; umask 077; ssh "$@" "$host" "$remote" > "$out"',
      'bash', partial, server.host, asRoot(server.host, `cat ${quote(`${backupDirectory}/${item.name}`)}`), ...sshOptions()])
    const [local, remote] = await Promise.all([sha256File(partial), remoteSha256(server.host, `${backupDirectory}/${item.name}`)])
    if (local !== remote) { await rm(partial, { force: true }); throw new Error(`${item.name} 复制后校验和不一致`) }
    await rename(partial, path.join(target, item.name))
  }
  const cutoff = Date.now() / 1000 - keepDays * 86400
  for (const item of items) if (item.time < cutoff) await rm(path.join(target, item.name), { force: true })
  log(`✓ ${target} 已与 ${server.name} 的备份同步`)
}

/** 经本机中转复制到另一台服务器（两台服务器之间不需要互信）：放在 /var/backups/solinker-offsite/<来源>/。 */
async function copyToServer(server, items, destination, keepDays, log) {
  const directory = `/var/backups/solinker-offsite/${server.name}`
  await rootRun(destination.host, `install -d -m 700 ${quote(directory)}`)
  const present = new Set((await rootRun(destination.host, `ls ${quote(directory)}`)).stdout.split('\n').filter(Boolean))
  for (const item of items) {
    if (present.has(item.name)) continue
    log(`  ${item.name}（${megabytes(item.size)}）→ ${destination.host}:${directory}`)
    await relay(server.host, `${backupDirectory}/${item.name}`, destination.host, `${directory}/${item.name}`)
  }
  await rootRun(destination.host, `find ${quote(directory)} -name '*.dump' -type f -mtime +${Number(keepDays)} -delete`)
  log(`✓ ${destination.host}:${directory} 已与 ${server.name} 的备份同步（保留 ${keepDays} 天）`)
}

/** 从一台服务器经本机管道复制一个文件到另一台，写到临时名、核对 SHA-256 后再改名。 */
async function relay(fromHost, fromFile, toHost, toFile) {
  const partial = `${toFile}.partial`
  await capture('bash', ['-c', 'set -eo pipefail; from=$1; read=$2; to=$3; write=$4; shift 4; ssh "$@" "$from" "$read" | ssh "$@" "$to" "$write"',
    'bash', fromHost, asRoot(fromHost, `cat ${quote(fromFile)}`), toHost,
    asRoot(toHost, `umask 077 && cat > ${quote(partial)}`), ...sshOptions()])
  const [source, copy] = await Promise.all([remoteSha256(fromHost, fromFile), remoteSha256(toHost, partial)])
  if (source !== copy) {
    await rootRun(toHost, `rm -f ${quote(partial)}`, { allowFailure: true })
    throw new Error(`${path.basename(fromFile)} 复制后校验和不一致`)
  }
  await rootRun(toHost, `mv ${quote(partial)} ${quote(toFile)}`)
  return source
}

// ── provision

export const provisionFiles = [
  'provision.sh', 'nginx-http.conf', 'nginx-https.conf', 'nginx-proxy.conf', 'egress-firewall.sh', 'verify-backup.sh',
  'solinker-backup.service', 'solinker-backup.timer', 'solinker-backup-verify.service', 'solinker-backup-verify.timer',
  'solinker-egress.service',
]

/** 初始化或补齐一台服务器（deploy/cloud/provision.sh）。返回是否已全部就绪。 */
export async function provision(server, { issueCert, email, keepPasswordLogin, timezone, swap, out }) {
  const { log } = out
  const reach = await ssh(server.host, 'true', { timeout: 30_000 })
  if (!reach.ok) throw new Error(`不能用密钥登录 ${server.host}：先把公钥加到服务器，并确认 sshd 打开了 PubkeyAuthentication${tail(reach, 2)}`)
  const remote = (await ssh(server.host, 'mktemp -d')).stdout.trim()
  if (!remote.startsWith('/')) throw new Error(`${server.host} 上建临时目录失败`)
  await capture('bash', ['-c', 'set -eo pipefail; dir=$1; host=$2; remote=$3; options=$4; shift 4; tar -C "$dir" -cf - "$@" | ssh $options "$host" "$remote"',
    'bash', path.join(repository, 'deploy/cloud'), server.host, `tar -C ${quote(remote)} -xf -`, sshOptions().join(' '), ...provisionFiles])
  // --key-login：上面的密钥登录成功了，服务器可以关掉密码登录。
  const args = ['--domain', server.domain, '--key-login']
  if (issueCert) args.push('--issue-cert')
  if (email) args.push('--email', email)
  if (keepPasswordLogin) args.push('--keep-password-login')
  if (timezone) args.push('--timezone', timezone)
  if (swap) args.push('--swap', swap)
  log(`初始化 ${describeServer(server)}（域名 ${server.domain}）…`)
  const command = `sh ${quote(`${remote}/provision.sh`)} ${args.map(quote).join(' ')}; code=$?; rm -rf ${quote(remote)}; exit $code`
  const result = await ssh(server.host, asRoot(server.host, command), {
    onOutput: (text) => { const shown = text.replace(/^PROVISION_READY=\d\n?/m, ''); process.stdout.write(shown); out.write(shown) },
    timeout: 3_600_000,
  })
  if (!result.ok) throw new Error(`provision 没有完成${tail(result, 3)}`)
  return keyValues(result.stdout).PROVISION_READY === '1'
}

// ── migrate-server

/**
 * 把一个站点从旧服务器搬到新服务器（deploy/cloud/README.md“迁移到新服务器”）。`rehearse` 不停机：取旧服务器此刻的备份
 * 恢复到新服务器并部署；否则正式切换：停旧 web → 最终备份 → 复制核对 → 新服务器恢复并部署。新服务器起来之前任何
 * 一步失败，都重新启动旧服务器的 web。
 */
export async function migrateServer({ from, to, rehearse, release, accept = [], out, confirm, rebuild = false }) {
  const { log } = out
  if (hostAddress(from.host) === hostAddress(to.host)) throw new Error('--from 与 --to 是同一台服务器')
  log(`检查 ${from.host} 与 ${to.host} …`)
  const [old, fresh] = await Promise.all([probe(from), probe(to)])
  if (!old.reachable) throw new Error(old.error)
  if (!fresh.reachable) throw new Error(fresh.error)
  if (!old.release) throw new Error(`${from.host} 上没有在运行的发布`)
  if (!old.secret) throw new Error(`${from.host} 的 runtime.env 没有 PAYLOAD_SECRET`)
  if (old.serverUrl !== to.url) throw new Error(`旧服务器的站点是 ${old.serverUrl}，新服务器在清单里是 ${to.url}：只能原样搬同一个站点`)
  const verdict = assess(to, { ...fresh, runtime: true, secret: fresh.secret ?? old.secret, serverUrl: fresh.serverUrl ?? old.serverUrl }, {})
  const blocking = verdict.problems.filter((problem) => !/证书|Nginx|web 容器|数据库容器|本机端口/.test(problem))
  if (blocking.length) throw new Error(`新服务器还不能接手：\n  ${blocking.join('\n  ')}\n先 pnpm run deploy provision ${to.name}`)
  const live = await lookup(to.domain, { all: true }).catch(() => [])
  const freshAddresses = new Set((await lookup(hostAddress(to.host), { all: true }).catch(() => [])).map((item) => item.address))
  if (live.some((item) => freshAddresses.has(item.address)))
    throw new Error(`${to.domain} 已经解析到 ${to.host}：新服务器已经在服务，再迁移会覆盖它之后写入的数据`)
  // 经 CDN（如 Cloudflare）时 DNS 看不出源站：两台在跑的构建不同时，看公网入口服务的是哪一台的。
  const publicly = await publicBuild(to.url)
  if (fresh.liveBuild && fresh.liveBuild !== old.liveBuild && publicly === fresh.liveBuild)
    throw new Error(`${to.url} 现在服务的是新服务器上的构建 ${publicly}：新服务器已经在服务，再迁移会覆盖它之后写入的数据`)
  const copyRuntime = !fresh.secret
  if (fresh.secret && fresh.secret !== old.secret)
    throw new Error('新服务器 runtime.env 的 PAYLOAD_SECRET 与旧服务器不同：既有密文和登录会话将不可用。删掉新服务器的 runtime.env 再运行，会原样复制旧的')
  const copyCert = Boolean(old.certEnd) && !fresh.certEnd

  let built
  if (release) {
    const found = fresh.releases.find((item) => item.name === release && item.complete)
    if (!found) throw new Error(`新服务器上没有完整的发布 ${release}`)
    built = { name: release, buildId: found.build }
  }

  log('\n迁移计划：')
  log(`  旧服务器 ${describeServer(from)}：正在运行 ${old.release}，数据库 ${old.databaseMb ?? '—'} MB`)
  log(`  新服务器 ${describeServer(to)}：部署 ${release ?? '本机 HEAD 的发布（没有就构建并上传）'}`)
  if (copyRuntime) log('  复制 runtime.env（新服务器还没有）')
  if (copyCert) log(`  复制 /etc/letsencrypt（${to.domain} 的证书，新服务器还没有）`)
  if (rehearse) log('  演练：旧服务器照常服务，把它此刻的备份恢复到新服务器并部署；不切 DNS，没有停机。')
  else {
    log('  正式切换：停旧服务器的 web（站点开始停机）→ 最终备份 → 复制到新服务器 → 恢复并部署 → 你切 DNS。')
    log('  新服务器起来之前任何一步失败，都会重新启动旧服务器的 web。')
  }
  if (!await confirm(rehearse ? '开始演练？' : '开始正式切换？')) throw new Error('已取消，两台服务器都没有变化')

  // --- Changes from here on.
  if (!built) {
    log('\n准备发布')
    built = await buildRelease({ url: to.url, platform: to.platform, out, rebuild })
    await shipRelease(to, built, fresh, out)
  }
  if (copyRuntime) {
    await capture('bash', ['-c', 'set -eo pipefail; from=$1; read=$2; to=$3; write=$4; shift 4; ssh "$@" "$from" "$read" | ssh "$@" "$to" "$write"',
      'bash', from.host, asRoot(from.host, `cat ${serverRoot}/runtime.env`), to.host,
      asRoot(to.host, `umask 077 && cat > ${serverRoot}/runtime.env.next && mv ${serverRoot}/runtime.env.next ${serverRoot}/runtime.env`), ...sshOptions()])
    const copied = await probe(to)
    if (copied.secret !== old.secret) throw new Error('复制 runtime.env 没有成功')
    log('已复制 runtime.env')
  }
  if (copyCert) {
    await capture('bash', ['-c', 'set -eo pipefail; from=$1; read=$2; to=$3; write=$4; shift 4; ssh "$@" "$from" "$read" | ssh "$@" "$to" "$write"',
      'bash', from.host, asRoot(from.host, 'tar -C /etc -czf - letsencrypt'), to.host, asRoot(to.host, 'tar -C /etc -xzf -'), ...sshOptions()])
    await rootRun(to.host, `test -f /etc/letsencrypt/live/${quote(to.domain)}/fullchain.pem`)
    log('已复制 /etc/letsencrypt')
  }

  const oldCompose = `docker compose --project-directory ${serverRoot} -f ${serverRoot}/compose.yaml`
  let restartOld = false
  const restore = async () => {
    if (!restartOld) return
    log('重新启动旧服务器的 web …')
    const started = await rootRun(from.host, `${oldCompose} start web`, { allowFailure: true })
    log(started.ok ? '旧服务器已恢复服务。' : `旧服务器的 web 没能启动，手动执行：ssh ${from.host} sudo ${oldCompose} start web`)
  }
  const interrupted = () => { restore().finally(() => process.exit(130)) }
  process.once('SIGINT', interrupted)
  try {
    if (!rehearse) {
      log('停止旧服务器的 web，站点开始停机 …')
      restartOld = true
      await rootRun(from.host, `${oldCompose} stop web`)
    }
    log('旧服务器备份 …')
    const archive = (await rootRun(from.host, `sh ${serverRoot}/backup.sh`, { timeout: 3_600_000 })).stdout.trim().split('\n').at(-1)
    if (!archive?.startsWith('/')) throw new Error('旧服务器备份失败')
    const target = `${backupDirectory}/migrated-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}.dump`
    await rootRun(to.host, `install -d -m 700 ${backupDirectory}`)
    log(`复制备份到新服务器 ${target} …`)
    await relay(from.host, archive, to.host, target)
    log('新服务器恢复备份 …')
    const here = `${serverRoot}/releases/${built.name}`
    await rootRun(to.host, `set -e; . ${here}/release.env; env SOLINKER_IMAGE="$SOLINKER_IMAGE" SOLINKER_RELEASE_DIR=${here}/app ` +
      `docker compose --project-directory ${serverRoot} -f ${here}/compose.yaml up -d --wait db && sh ${here}/restore.sh ${quote(target)}`,
    { timeout: 3_600_000, onOutput: (text) => out.write(text) })

    log(`新服务器部署 ${built.name}：`)
    const plan = await planRelease(to, built.name)
    log(plan.text.replace(/^/gm, '  '))
    if (!plan.ok) throw new Error('部署计划没有通过')
    if (plan.deletes.length && !deletesAccepted(plan.deletes, accept))
      throw new Error(`${built.name} 有会删除数据的迁移（${plan.deletes.join(',')}）：看过上面的说明后加 --accept-deletes=${plan.deletes.join(',')} 重新执行`)
    await runDeploy(to, built.name, plan.deletes, out)
    restartOld = false
    log(`新服务器已在运行 ${built.name}。`)
    if (!rehearse) {
      // 旧服务器的库停在切换那一刻：留下标记，之后的 deploy.sh、sync、rollback 都不会再把它的 web 拉起来。
      await rootRun(from.host, `printf 'moved_to=%s\ntime=%s\n' ${quote(to.host)} "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > ${serverRoot}/RETIRED`)
      log(`已在旧服务器留下 ${serverRoot}/RETIRED：它不会再被部署`)
    }
  } catch (error) {
    await restore()
    throw error
  } finally {
    process.removeListener('SIGINT', interrupted)
  }

  log('\n补齐新服务器的设置（provision）…')
  const ready = await provision(to, { out }).catch((error) => { log(`⚠ provision 没有全部完成：${error.message}`); return false })
  const served = await verifyServed(to, built.buildId)
  log(served.ok ? `✓ 经新服务器的入口，${to.url} 服务构建 ${built.buildId}` : `⚠ 从本机经新服务器入口核对失败：${served.detail}`)
  if (!ready) log(`⚠ 新服务器还有没就绪的项，看上面的输出；之后 pnpm run deploy provision ${to.name}`)
  log('')
  if (rehearse) {
    log(`演练通过：新服务器上是 ${new Date().toTimeString().slice(0, 5)} 的数据副本，旧服务器照常服务。`)
    log(`  检查：本机 hosts 加一行“${hostAddress(to.host)} ${to.domain}”后打开 ${to.url}，查完删掉这一行。`)
    log('  正式切换：去掉 --rehearse 再运行一次（会用切换那一刻的数据覆盖新服务器上的副本）。')
  } else {
    log('切换完成，旧服务器 web 已停，数据库保留在切换时的状态。现在：')
    log(`  1. 把 ${to.domain} 与 www.${to.domain} 的 A 记录改成 ${hostAddress(to.host)}；生效前访问旧地址会看到 502。`)
    log(`  2. 在本机服务器清单里把 ${from.name} 移到 retired，${to.name} 设为 primary（如果旧的是）。`)
    log(`  3. 生效后 pnpm run deploy status 检查；旧服务器的证书续期会失败，可停用：ssh ${from.host} sudo systemctl disable --now certbot.timer`)
    log(`  4. 异地备份：pnpm run deploy backup copy ${to.name} --to ${from.name}`)
  }
}
