import { createHash, randomBytes } from 'node:crypto'
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { capture, repository } from './io.mjs'
import { assess, probe, running } from './probe.mjs'
import { buildGroups, describeServer } from './servers.mjs'
import { asRoot, hostAddress, keyValues, quote, rootRun, ssh, sshOptions, tail } from './ssh.mjs'
import { applyRuntimeEnv } from './runtime-env.mjs'

/**
 * Cloud 发布：本机构建 → 上传到每台服务器 → 每台的部署计划 → 确认删数据的迁移 → 逐台部署（预发在前，失败即停）→ 从本机
 * 经公网入口核对每台服务的构建。服务器上的部分是 deploy/cloud/deploy.sh。同一提交按站点地址与架构各构建一次
 * （NEXT_PUBLIC_SERVER_URL 在构建时写进产物），构建好的发布留在 output/cloud-release，重复部署同一提交时直接用。
 */

export const serverRoot = '/opt/solinker'
const keptDirectory = path.join(repository, 'output/cloud-release')
/** 发布目录里随发布一起放的服务器脚本（deploy.sh 从这里取用，部署成功后 compose.yaml 与两个备份脚本装进 /opt/solinker）。 */
export const releaseFiles = ['compose.yaml', 'backup.sh', 'deploy.sh', 'reset.sh', 'restore.sh', 'verify-backup.sh']
/** 运行时镜像的依赖键覆盖 Dockerfile deps 阶段的全部输入，外加 Dockerfile 自己和目标架构。 */
export const dependencyFiles = [
  'deploy/cloud/Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'patches/*',
  'packages/contracts/package.json', 'packages/api/package.json', 'packages/browser-mirror/package.json',
  'packages/ui/package.json', 'apps/cloud/package.json',
]

const workspaces = dependencyFiles.filter((file) => file.endsWith('/package.json')).map((file) => path.dirname(file))

// Admin 是嵌套的独立工作区。宿主机上的 Next 构建也要排除它，不能只依赖 .dockerignore。
export const cloudSourcePaths = [
  '.dockerignore', 'deploy/cloud', 'scripts/build-package.mjs', 'patches', ...workspaces,
  ...dependencyFiles.filter((file) => !file.includes('/')),
  ':!apps/cloud/admin', ':!apps/cloud/tests', ':!apps/cloud/scripts/eval-*.ts',
  ':!apps/cloud/.env', ':!apps/cloud/.env.*',
]

// 只传工具所需的宿主环境，避免将本地数据库、生产密钥或其他 NEXT_PUBLIC_* 写入发布。
export function nativeBuildEnv(host = process.env) {
  const keys = ['HOME', 'TMPDIR', 'USER', 'LANG', 'PNPM_HOME', 'VOLTA_HOME', 'XDG_CACHE_HOME',
    'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS']
  return {
    // Volta 直接启动 node 时会把自身的命令目录从 PATH 移除。
    PATH: [host.PATH, host.VOLTA_HOME && path.join(host.VOLTA_HOME, 'bin')].filter(Boolean).join(path.delimiter),
    ...Object.fromEntries(keys.filter((key) => host[key]).map((key) => [key, host[key]])),
    NEXT_TELEMETRY_DISABLED: '1', ELECTRON_SKIP_BINARY_DOWNLOAD: '1', PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
  }
}

// Linux 的根依赖在运行时镜像内，各工作区的嵌套依赖已由 Docker 导出。只移动本机编译产物。
export async function addNativeOutputs(source, app) {
  for (const workspace of workspaces) {
    if (!workspace.startsWith('packages/')) continue
    const manifest = JSON.parse(await readFile(path.join(source, workspace, 'package.json'), 'utf8'))
    if (manifest.scripts?.build) await rename(path.join(source, workspace, 'dist'), path.join(app, workspace, 'dist'))
  }
  const next = path.join(source, 'apps/cloud/.next')
  await rm(path.join(next, 'cache'), { recursive: true, force: true })
  await mkdir(path.join(next, 'cache'))
  await rename(next, path.join(app, 'apps/cloud/.next'))
}

export function releaseName(date, commit) {
  return `${date}-${commit.slice(0, 12)}`
}

/** output/cloud-release 下按站点地址与架构分开放：solipaw.com-amd64。 */
export function releaseSlug(url, platform) {
  return `${new URL(url).host.replace(/[^a-z0-9.-]/gi, '_')}-${platform.replace('linux/', '')}`
}

export function parseReleaseEnv(text) {
  const values = keyValues(text)
  return {
    image: values.SOLINKER_IMAGE, key: values.DEPENDENCY_KEY, schema: values.SCHEMA_VERSION, url: values.SERVER_URL,
    buildId: values.BUILD_ID, commit: values.COMMIT, platform: values.PLATFORM,
  }
}

async function dependencyKey(source, platform) {
  const hash = createHash('sha256')
  for (const pattern of dependencyFiles) {
    const files = pattern.endsWith('/*')
      ? (await readdir(path.join(source, pattern.slice(0, -2)))).sort().map((name) => `${pattern.slice(0, -1)}${name}`)
      : [pattern]
    for (const file of files) hash.update(await readFile(path.join(source, file)))
  }
  hash.update(`platform=${platform}\n`)
  return hash.digest('hex').slice(0, 12)
}

async function headRelease() {
  const commit = (await capture('git', ['rev-parse', 'HEAD'])).stdout.trim()
  const date = (await capture('git', ['log', '-1', '--format=%cd', '--date=format:%Y%m%d', 'HEAD'])).stdout.trim()
  return { commit, name: releaseName(date, commit) }
}

export async function headCommit() {
  return (await capture('git', ['rev-parse', '--short=12', 'HEAD'])).stdout.trim()
}

async function imageExists(image) {
  return (await capture('docker', ['image', 'inspect', image], { allowFailure: true })).ok
}

/** 已构建好的发布：release.env 写在最后，有它而且构建标识对得上才算完整。 */
async function readKept(directory) {
  try {
    const built = parseReleaseEnv(await readFile(path.join(directory, 'release.env'), 'utf8'))
    const buildId = (await readFile(path.join(directory, 'app/apps/cloud/.next/BUILD_ID'), 'utf8')).trim()
    if (!built.buildId || built.buildId !== buildId || !await imageExists(built.image)) return undefined
    return { ...built, name: path.basename(directory), directory }
  } catch {
    return undefined
  }
}

/**
 * 从已提交的 HEAD 构建一个发布（git archive 的快照，工作区改动不进发布）。返回
 * { name, directory, image, key, schema, url, buildId, commit, platform }。`rebuild` 为 false 时同一提交、同一站点地址
 * 已构建过就直接用。
 */
export async function buildRelease({ url, platform, out, rebuild = false }) {
  const { log } = out
  const { commit, name } = await headRelease()
  const directory = path.join(keptDirectory, releaseSlug(url, platform), name)
  if (!rebuild) {
    const kept = await readKept(directory)
    if (kept) {
      log(`  用已构建的 ${name}（${url}，${platform}，构建 ${kept.buildId}）`)
      return kept
    }
  }
  log(`  构建 ${name}（${url}，${platform}）…`)
  const work = await mkdtemp(path.join(os.tmpdir(), 'solipaw-release-'))
  let database
  try {
    const source = path.join(work, 'source')
    await mkdir(source)
    await out.run('bash', ['-c', 'set -eo pipefail; dest=$1; shift; git archive "$@" | tar -x -C "$dest"',
      'bash', source, commit, ...cloudSourcePaths], { cwd: repository })
    const key = await dependencyKey(source, platform)
    const image = `solinker-runtime:${key}`
    const migrations = (await readdir(path.join(source, 'apps/cloud/src/migrations')))
      .filter((file) => file.endsWith('.ts') && file !== 'index.ts').map((file) => file.slice(0, -3)).sort()
    const schema = migrations.at(-1)

    // SOLIPAW_DEBIAN_MIRROR 没设时用阿里云镜像（Docker Desktop 内置代理访问 deb.debian.org 会 502），设为空用官方源。
    const mirror = process.env.SOLIPAW_DEBIAN_MIRROR ?? 'mirrors.aliyun.com'
    const args = ['build', '--platform', platform, '--build-arg', `DEBIAN_MIRROR=${mirror}`,
      '-f', path.join(source, 'deploy/cloud/Dockerfile')]
    for (const variable of ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY'])
      if (process.env[variable]) args.push('--build-arg', `${variable}=${process.env[variable]}`)
    const release = path.join(work, 'release')
    await out.run('docker', [...args, '--target', 'artifact', '--output', `type=local,dest=${path.join(release, 'app')}`, source])
    await out.run('docker', [...args, '--target', 'runtime', '--build-arg', `DEPENDENCY_KEY=${key}`, '-t', image, source])

    log(`  本机编译 Cloud（${process.platform}/${process.arch}），运行环境 ${platform}`)
    const env = nativeBuildEnv()
    const options = { cwd: source, env }
    await out.run('pnpm', ['install', '--filter', '@solipaw/cloud...', '--frozen-lockfile', '--ignore-scripts', '--prefer-offline'], options)
    await out.run('pnpm', ['rebuild', 'esbuild', 'sharp', '@swc/core', 'unrs-resolver'], options)
    await out.run('pnpm', ['--recursive', '--filter', '@solipaw/cloud^...', '--if-present', 'run', 'build'], options)

    // Next.js 构建会初始化 Payload 并执行迁移：给它一个空的临时库，构建完删掉。不要把生产密钥传给构建。
    const password = randomBytes(16).toString('hex')
    database = `solipaw-build-db-${process.pid}`
    await capture('docker', ['run', '-d', '--rm', '--name', database, '-e', 'POSTGRES_USER=build', '-e', 'POSTGRES_DB=build',
      '-e', `POSTGRES_PASSWORD=${password}`, '-p', '127.0.0.1::5432', 'postgres:16-alpine'])
    for (let tries = 0; ; tries++) {
      if ((await capture('docker', ['exec', database, 'pg_isready', '-h', '127.0.0.1', '-U', 'build', '-d', 'build'], { allowFailure: true })).ok) break
      if (tries > 60) throw new Error('临时构建数据库没有就绪')
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    const port = /:(\d+)\s*$/m.exec((await capture('docker', ['port', database, '5432/tcp'])).stdout)?.[1]
    if (!port) throw new Error('无法获取临时构建数据库端口')
    const production = { cwd: source, env: {
      ...env, NODE_ENV: 'production', NEXT_PUBLIC_SERVER_URL: url,
      DATABASE_URL: `postgresql://build:${password}@127.0.0.1:${port}/build`,
      PAYLOAD_SECRET: randomBytes(32).toString('hex'), GOOGLE_AUTH_ENABLED: 'false', GOOGLE_REGISTRATION_ENABLED: 'false',
    } }
    await out.run('pnpm', ['--filter', '@solipaw/cloud', 'db:migrate'], production)
    await out.run('pnpm', ['--filter', '@solipaw/cloud', 'build'], {
      cwd: source, env: { ...production.env, NODE_OPTIONS: '--max-old-space-size=4096' },
    })
    await capture('docker', ['rm', '-f', database], { allowFailure: true })
    database = undefined
    await addNativeOutputs(source, path.join(release, 'app'))

    for (const file of releaseFiles) await cp(path.join(source, 'deploy/cloud', file), path.join(release, file))
    const buildId = (await readFile(path.join(release, 'app/apps/cloud/.next/BUILD_ID'), 'utf8')).trim()
    await writeFile(path.join(release, 'release.env'), [
      `SOLINKER_IMAGE=${image}`, `DEPENDENCY_KEY=${key}`, `SCHEMA_VERSION=${schema}`, `SERVER_URL=${url}`,
      `BUILD_ID=${buildId}`, `COMMIT=${commit}`, `PLATFORM=${platform}`, '',
    ].join('\n'))
    // 固定的修改时间加上按校验和比较：与服务器上当前发布相同的文件直接硬链接，不重传。
    await capture('find', [release, '-exec', 'touch', '-h', '-t', '202001010000', '{}', '+'])
    await rm(directory, { recursive: true, force: true })
    await mkdir(path.dirname(directory), { recursive: true })
    await rename(release, directory).catch(async () => {
      await cp(release, directory, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true })
    })
    // The files keep their fixed times; the directory records when it was built, which is what pruning goes by.
    const now = new Date()
    await utimes(directory, now, now)
    await pruneKept(path.dirname(directory), 3, name)
    log(`  已构建 ${name}：运行时镜像 ${image}，构建 ${buildId}`)
    return { name, directory, image, key, schema, url, buildId, commit, platform }
  } finally {
    if (database) await capture('docker', ['rm', '-f', database], { allowFailure: true })
    await rm(work, { recursive: true, force: true })
  }
}

async function pruneKept(directory, keep, current) {
  const entries = []
  for (const name of await readdir(directory))
    if (name !== current) entries.push({ name, time: (await stat(path.join(directory, name))).mtimeMs })
  for (const entry of entries.sort((a, b) => b.time - a.time).slice(keep - 1))
    await rm(path.join(directory, entry.name), { recursive: true, force: true })
}

/**
 * 把发布放到服务器上：运行时镜像缺了才上传（只有依赖变了才会缺），产物用 rsync 同步，与当前发布相同的文件硬链接。
 * 服务器正在运行同名发布时不重新同步（改写正在服务的文件会混用两次构建）。上传后核对服务器上的构建标识。
 */
export async function shipRelease(server, built, state, out) {
  const { log } = out
  const host = server.host
  const label = await rootRun(host, `docker image inspect --format '{{ index .Config.Labels "solinker.dependencies" }}' ${quote(built.image)}`,
    { allowFailure: true })
  if (label.ok && label.stdout.trim() === built.key) log(`  ${server.name}：已有运行时镜像 ${built.image}`)
  else {
    log(`  ${server.name}：上传运行时镜像 ${built.image}（服务器还没有这组依赖，约几百 MB）…`)
    await out.run('bash', ['-c', 'set -eo pipefail; image=$1; host=$2; remote=$3; shift 3; docker save "$image" | gzip -1 | ssh "$@" "$host" "$remote"',
      'bash', built.image, host, asRoot(host, 'gunzip | docker load'), ...sshOptions()])
    const loaded = await rootRun(host, `docker image inspect --format '{{ index .Config.Labels "solinker.dependencies" }}' ${quote(built.image)}`)
    if (loaded.stdout.trim() !== built.key) throw new Error(`${server.name} 上的运行时镜像依赖键不对：${loaded.stdout.trim()}`)
  }
  const directory = `${serverRoot}/releases/${built.name}`
  if (state.release === built.name) {
    log(`  ${server.name}：正在运行 ${built.name}，不重新同步它的文件`)
  } else {
    log(`  ${server.name}：同步发布 ${built.name} …`)
    await rootRun(host, `install -d -m 755 ${quote(directory)}`)
    const args = ['-rlptc', '--delete', '-z', '--stats', '-e', ['ssh', ...sshOptions()].join(' '),
      `--rsync-path=${host.startsWith('root@') ? 'rsync' : 'sudo -n rsync'}`]
    if (state.release) args.push(`--link-dest=${serverRoot}/releases/${state.release}`)
    const synced = await capture('rsync', [...args, `${built.directory}/`, `${host}:${directory}/`])
    for (const line of synced.stdout.split('\n'))
      if (/Number of (regular )?files transferred|Total transferred file size|Total bytes sent/.test(line)) log(`    ${line.trim()}`)
  }
  const check = await rootRun(host, `cat ${quote(`${directory}/app/apps/cloud/.next/BUILD_ID`)}; echo; sed -n 's/^BUILD_ID=//p' ${quote(`${directory}/release.env`)}`,
    { allowFailure: true })
  const [served, recorded] = check.stdout.split('\n').map((line) => line.trim())
  if (served !== built.buildId || recorded !== built.buildId)
    throw new Error(`${server.name} 上的发布 ${built.name} 不完整：构建标识 ${served || '无'}／${recorded || '无'}，应为 ${built.buildId}`)
}

/** 服务器上的部署计划（deploy.sh --plan）：不改动服务器，只在数据库副本上演练迁移。 */
export async function planRelease(server, name) {
  const result = await rootRun(server.host, `sh ${serverRoot}/releases/${name}/deploy.sh --plan 2>&1`, { allowFailure: true, timeout: 3_600_000 })
  const values = keyValues(result.stdout)
  const text = result.stdout.split('\n').filter((line) => line && !/^(PLAN_MODE|PLAN_PENDING|ACCEPT_DELETES)=/.test(line)).join('\n')
  return {
    ok: result.ok, text: text || result.stderr.trim(), mode: values.PLAN_MODE,
    pending: (values.PLAN_PENDING ?? '').split(' ').filter(Boolean),
    deletes: (values.ACCEPT_DELETES ?? '').split(',').filter(Boolean),
  }
}

/** 已确认的删数据迁移是否覆盖这台服务器的全部。 */
export function deletesAccepted(deletes, accepted) {
  const set = new Set(accepted)
  return deletes.every((migration) => set.has(migration))
}

/**
 * 运行 deploy.sh。它在服务器上自成一个 systemd 单元，SSH 断开不影响；断开时按它打印的日志路径重新连上，
 * 跟到它写下结果为止。成功返回，失败抛错。
 */
export async function runDeploy(server, name, accepted, out) {
  const { log, write } = out
  const host = server.host
  const command = `sh ${serverRoot}/releases/${name}/deploy.sh${accepted.length ? ` --accept-deletes=${accepted.join(',')}` : ''}`
  let logPath
  const show = (text) => {
    process.stdout.write(text.replace(/^/gm, '    '))
    write(text)
    logPath ??= /DEPLOY_LOG=(\S+)/.exec(text)?.[1] ?? /日志 (\/\S+?\.log)/.exec(text)?.[1]
  }
  let result = await ssh(host, asRoot(host, command), { onOutput: show })
  for (let attempt = 1; result.code === 255 && logPath && attempt <= 20; attempt++) {
    log(`  ${server.name}：SSH 断开，部署仍在服务器上继续；${attempt * 5} 秒后重新连上跟日志（第 ${attempt} 次）…`)
    await new Promise((resolve) => setTimeout(resolve, attempt * 5000))
    const follow = `log=${quote(logPath)}; tail -n +1 -f "$log" & t=$!; while [ ! -e "$log.status" ]; do sleep 1; done; ` +
      'sleep 1; kill $t 2> /dev/null; exit "$(cat "$log.status")"'
    result = await ssh(host, asRoot(host, follow), { onOutput: show })
  }
  if (!result.ok) throw new Error(`${server.name} 部署 ${name} 失败${logPath ? `（日志 ${logPath}，pnpm run deploy logs ${server.name}）` : tail(result)}`)
}

/**
 * 从本机经这台服务器的公网入口（Nginx 与证书）请求 /api/app-version，核对它服务的构建。用 curl --connect-to
 * 直接连这台服务器，不依赖 DNS 已经指向它（迁移演练时还没有），也绕过 CDN。源站证书不受公共信任时（如 Cloudflare
 * Origin 证书，只给 CDN 用）改为不校验证书再请求一次：这里核对的是构建，证书由 CDN 面向访客。返回的 `untrusted` 说明这一点。
 */
export async function verifyServed(server, buildId, { attempts = 4, delayMs = 5000 } = {}) {
  const url = new URL(server.url)
  const port = url.port || (url.protocol === 'https:' ? '443' : '80')
  const connect = server.connect ?? `${hostAddress(server.host)}:${port}`
  let detail = '', untrusted = false
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const request = () => capture('curl', ['-sS', '--max-time', '20', ...(untrusted ? ['--insecure'] : []),
      '--connect-to', `${url.hostname}:${port}:${connect}`, `${server.url}/api/app-version`], { allowFailure: true })
    let result = await request()
    // curl 60：证书链不受信任；51：证书与域名不符（都是源站专用证书的情况）。
    if (!untrusted && [51, 60].includes(result.code)) {
      untrusted = true
      result = await request()
    }
    const build = /"build":"([^"]*)"/.exec(result.stdout)?.[1]
    if (build === buildId) return { ok: true, build, untrusted }
    detail = build ? `返回构建 ${build}` : (result.stderr || result.stdout).trim().split('\n').at(-1) || '无响应'
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, delayMs))
  }
  return { ok: false, detail: `${server.url}（连 ${connect}）${detail}，应为 ${buildId}` }
}

/** 经正常的公网路径（DNS、CDN）请求站点，返回它服务的构建；拿不到时 undefined。 */
export async function publicBuild(siteUrl) {
  const result = await capture('curl', ['-sS', '--max-time', '15', `${siteUrl}/api/app-version`], { allowFailure: true })
  return /"build":"([^"]*)"/.exec(result.stdout)?.[1]
}

/** 并行查看每台服务器的现状并判断；返回 Map(server.name → { state, verdict })。 */
export async function inspect(targets, { head } = {}) {
  const results = await Promise.all(targets.map(async (server) => {
    const state = await probe(server).catch((error) => ({ reachable: false, error: error.message }))
    return [server.name, { state, verdict: assess(server, state, { head }) }]
  }))
  return new Map(results)
}

/** 部署前检查：有挡住部署的问题就列出来并停止，服务器都没有变化。 */
export function requireDeployable(targets, inspected, log) {
  const blocked = []
  for (const server of targets) {
    const { state, verdict } = inspected.get(server.name)
    const now = running(state)
    log(`  ${describeServer(server)}：${!state.reachable ? '连不上' : now.name ? `运行 ${now.name}` : '还没有部署过'}`)
    for (const problem of verdict.problems) log(`    ✗ ${problem}`)
    for (const warning of verdict.warnings) log(`    ⚠ ${warning}`)
    if (state.deploying || state.lock === 'busy') blocked.push(`${server.name} 正在部署或备份`)
    else if (verdict.problems.length) {
      // 第一次部署之前 web 本来就没在跑、站点可能还没有证书：只拦与部署本身有关的问题。
      const fatal = now.name ? verdict.problems : verdict.problems.filter((problem) => !/证书|Nginx/.test(problem))
      if (fatal.length) blocked.push(`${server.name}：${fatal.join('；')}`)
    }
  }
  if (blocked.length) throw new Error(`部署前检查没有通过，服务器都没有变化：\n  ${blocked.join('\n  ')}`)
}

/**
 * Cloud 的完整发布。`mode`：deploy 构建、上传并部署；upload 只构建与上传；build 只构建（targets 只用来决定站点地址）。
 * `confirmDeletes(server, deletes)` 在有删数据的迁移、又没有被 `accept` 覆盖时询问，返回 true 才部署。
 * `runtimeEnv` 是部署前检查得到的 runtime.env 计划（runtime-env.mjs），每台在切换前补上缺少的变量。
 * 返回每台的结果 [{ server, release, result: 'deployed'|'uploaded'|'built'|'failed'|'skipped', detail }]。
 */
export async function releaseCloud({ targets, mode, accept = [], out, confirmDeletes, rebuild = false, inspected, runtimeEnv }) {
  const { log } = out
  const results = new Map(targets.map((server) => [server.name, { server, result: 'skipped' }]))
  const built = new Map()
  for (const group of buildGroups(targets)) {
    const release = await buildRelease({ url: group.url, platform: group.platform, out, rebuild })
    for (const server of group.servers) built.set(server.name, release)
  }
  if (mode === 'build') {
    for (const server of targets) Object.assign(results.get(server.name), { result: 'built', release: built.get(server.name).name })
    return [...results.values()]
  }

  log('\n上传')
  for (const server of targets) {
    await shipRelease(server, built.get(server.name), inspected.get(server.name).state, out)
    Object.assign(results.get(server.name), { result: 'uploaded', release: built.get(server.name).name })
  }
  if (mode === 'upload') {
    for (const server of targets) log(`  ${server.name}：部署用 pnpm run deploy --cloud deploy --host ${server.name}`)
    return [...results.values()]
  }

  log('\n部署计划（只读，在数据库副本上演练迁移）')
  const plans = await Promise.all(targets.map((server) => planRelease(server, built.get(server.name).name)))
  const accepted = new Map()
  for (const [index, server] of targets.entries()) {
    const plan = plans[index]
    log(`\n  ── ${describeServer(server)}`)
    log(plan.text.replace(/^/gm, '    '))
    if (!plan.ok) throw new Error(`${server.name} 的部署计划没有通过，服务器都没有变化`)
  }
  for (const [index, server] of targets.entries()) {
    const { deletes } = plans[index]
    if (deletes.length && !deletesAccepted(deletes, accept)) {
      if (!confirmDeletes || !await confirmDeletes(server, deletes))
        throw new Error(`${server.name} 有会删除数据的迁移（${deletes.join(',')}）：看过上面的说明后加 --accept-deletes=${deletes.join(',')}；服务器都没有变化`)
    }
    accepted.set(server.name, deletes)
  }

  for (const server of targets) {
    const release = built.get(server.name)
    log(`\n━━ 部署 ${describeServer(server)}：${release.name}`)
    try {
      // 新变量要在容器重建前写好：deploy.sh 用 runtime.env 启动新容器。
      await applyRuntimeEnv(server, runtimeEnv?.get(server.name), log)
      await runDeploy(server, release.name, accepted.get(server.name), out)
      const served = await verifyServed(server, release.buildId)
      if (!served.ok) throw new Error(`${server.name} 已切换，但从公网入口核对失败：${served.detail}`)
      log(`  ✓ ${server.url} 服务构建 ${release.buildId}${served.untrusted ? '（源站证书不受公共信任，如 CDN 源站证书，已按构建核对）' : ''}`)
      Object.assign(results.get(server.name), { result: 'deployed' })
    } catch (error) {
      Object.assign(results.get(server.name), { result: 'failed', detail: error.message })
      const rest = targets.slice(targets.indexOf(server) + 1)
      if (rest.length) log(`\n  ${server.name} 没有成功，后面的 ${rest.map((item) => item.name).join('、')} 不再部署（已上传，没有切换）。`)
      break
    }
  }
  return [...results.values()]
}

export function summarize(results, log) {
  const labels = { deployed: '✓ 已部署', uploaded: '已上传', built: '已构建', failed: '✗ 失败', skipped: '— 未部署' }
  log('\n结果')
  for (const item of results)
    log(`  ${item.server.name.padEnd(10)} ${labels[item.result]}${item.release ? ` ${item.release}` : ''}${item.detail ? `\n             ${item.detail}` : ''}`)
  return results.every((item) => item.result !== 'failed' && item.result !== 'skipped')
}

