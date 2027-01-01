/**
 * 发布与运维入口：`pnpm run deploy [子命令]`（`pnpm deploy` 是 pnpm 自带命令，要带 run）。说明见 deploy/cloud/README.md。
 *
 * 不带子命令是发布：选择要发布的部分 → 检查本机与服务器 → 选择版本、平台或放量 → 摘要确认 → Cloud（构建一次，逐台上传、
 * 演练、部署、核对，预发在前、失败即停）→ 桌面构建并发布至 GitHub Releases，或单独调整灰度并核对
 * 线上更新清单。问题在开始执行前全部问完，执行中唯一的确认是服务器计划里有删数据的迁移。每个问题都有对应的参数，参数
 * 齐全时不再提问（非交互终端必须给全）。桌面部分的设计见 deploy/cloud/README.md。
 *
 * 子命令：status、sync、rollback、logs、backup、provision、migrate-server、doctor（pnpm run deploy help <子命令>）。
 * Cloud 目标来自本机服务器清单或显式指定的地址。
 */
import path from 'node:path'
import { checkbox, confirm, input, number, select } from '@inquirer/prompts'
import { Command, Option } from 'commander'
import {
  allTargets, buildDesktop, currentVersion, localTargets, nextVersion,
  normalizeTargets, stagedRelease,
} from '../../apps/electron/scripts/release.mjs'
import { branchState, trackedChanges } from './git.mjs'
import { capture, openLog, readLastAnswers, repository, saveLastAnswers } from './io.mjs'
import { backup, localProblems, logs, migrateServer, provision, rollback, status } from './ops.mjs'
import {
  applyPatch, compareVersions, describeAction, describeRollout, isVersion, parseMinimum, parseRolloutAction,
  rolloutPatch, rolloutProblems, versionChoices,
} from './plan.mjs'
import { running } from './probe.mjs'
import { readRollout, RolloutUnavailableError, sshReachable, verifyOffers, writeRollout } from './remote.mjs'
import {
  assertInventory, describeServer, primaryServer, resolveAnyServer, resolveServer, resolveTargets, servers,
} from './servers.mjs'
import { headCommit, inspect, releaseCloud, requireDeployable, summarize } from './cloud.mjs'
import { planRuntimeEnv } from './runtime-env.mjs'

const mirrors = {
  ELECTRON_MIRROR: 'https://npmmirror.com/mirrors/electron/',
  ELECTRON_BUILDER_BINARIES_MIRROR: 'https://npmmirror.com/mirrors/electron-builder-binaries/',
}
const percentPresets = [1, 5, 10, 20, 50]
const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY)

const program = new Command('deploy')
  .description('发布 Cloud 和桌面客户端，管理服务器：先问完所有选项，确认后一次执行完')
  .enablePositionalOptions()
  .helpCommand(true)
  .addOption(new Option('--cloud <mode>', 'Cloud：deploy 构建并部署，upload 构建并上传、不切换，build 只构建，skip 不发')
    .choices(['deploy', 'upload', 'build', 'skip']))
  .option('--host <servers>', 'Cloud 目标可用清单名称、production、staging、all 或 user@host，多个目标用逗号分隔。' +
    '默认 SOLIPAW_DEPLOY_HOST，都没有时交互选择、非交互用 primary')
  .option('--domain <domain>', '--host 写 user@host（清单外的服务器）时它的域名')
  .option('--accept-deletes <migrations>', '确认会删除数据的迁移，逗号分隔（部署计划会列出）')
  .option('--rebuild', '同一提交已构建过也重新构建')
  .addOption(new Option('--electron <mode>', '桌面端：release 构建并发布到 GitHub Releases，build 只构建，upload 发布已构建的，' +
    'rollout 只调整灰度，skip 不发').choices(['release', 'build', 'upload', 'rollout', 'skip']))
  .option('--electron-version <spec>', 'patch、minor、major、current 或 x.y.z')
  .option('--targets <list>', `平台，逗号分隔：${allTargets.join(',')}`)
  .option('--rollout <action>', '1–100 灰度比例，early 只给优先设备，full 全量，withdraw 撤下灰度，none 不改')
  .option('--rollout-version <version>', '只调整灰度时要放量的版本')
  .option('--minimum <version>', '最低可用版本：keep 不改，none 清除，或 x.y.z')
  .option('--mirror', '用国内镜像下载 Electron 与打包工具')
  .option('--no-mirror', '不用镜像')
  .option('--allow-dirty', '工作区有未提交改动时不再确认')
  .option('--allow-unpushed', '不在 main 或有未推送提交时不再确认')
  .option('-y, --yes', '跳过最后的确认')
  .option('--dry-run', '检查并打印计划，不执行')
  .showHelpAfterError()
  .action((options) => withLog((out) => releaseCommand(options, out)))

program.command('status').argument('[servers]', '服务器，默认 all')
  .description('每台服务器的发布、健康、备份、证书与问题（只读）')
  .option('--json', '输出 JSON')
  .option('--history <n>', '每台显示几条部署记录', '3')
  .action((spec, options) => withLog(async (out) => {
    const healthy = await status(resolveTargets(spec ?? 'all'), { head: await headCommit(), log: out.log, json: options.json, history: Number(options.history) })
    if (!healthy) process.exitCode = 1
  }, { quiet: options.json }))

program.command('sync').argument('[servers]', '服务器，默认 all')
  .description('把运行的不是本机 HEAD 的服务器更新到 HEAD（构建一次，预发在前，失败即停）')
  .option('--include-new', '也部署还没有部署过的服务器')
  .option('--accept-deletes <migrations>', '确认会删除数据的迁移，逗号分隔')
  .option('--rebuild', '同一提交已构建过也重新构建')
  .option('--allow-dirty', '工作区有未提交改动时不再确认')
  .option('-y, --yes', '跳过确认')
  .action((spec, options) => withLog((out) => syncCommand(spec ?? 'all', options, out)))

program.command('rollback').argument('<server>', '服务器')
  .description('切回服务器上的另一个发布（默认上一次成功部署的），执行那个发布自己的 deploy.sh')
  .option('--to <release>', '要回到的发布名')
  .option('--accept-deletes <migrations>', '确认会删除数据的迁移，逗号分隔')
  .option('-y, --yes', '跳过确认')
  .action((spec, options) => withLog((out) => rollback(resolveServer(spec), {
    to: options.to, accept: list(options.acceptDeletes), out,
    confirm: (message) => ask(options.yes, message),
    choose: interactive && !options.yes ? (releases, fallback) => select({
      message: '回到哪个发布',
      choices: releases.map((release) => ({ name: `${release.name}（结构 ${release.schema || '—'}）`, value: release.name })),
      default: fallback,
    }) : undefined,
  })))

program.command('logs').argument('<server>', '服务器')
  .description('查看日志：deploy 最近一次部署、web、db、nginx 错误日志、backup 备份与校验、history 部署记录')
  .addOption(new Option('--source <source>', '日志来源').choices(['deploy', 'web', 'db', 'nginx', 'backup', 'history']).default('deploy'))
  .option('-n, --lines <n>', '行数', '200')
  .option('-f, --follow', '持续跟随')
  .action((spec, options) => withLog((out) => logs(resolveServer(spec), { ...options, out })))

program.command('backup').argument('<action>', 'list 列出，now 立即备份，verify 恢复到临时库验证，copy 复制到别处')
  .argument('<server>', '服务器（可以是已停用的）')
  .description('备份：列出、立即备份、恢复验证、异地复制（复制只传目的地没有的，逐个核对 SHA-256）')
  .option('--archive <name>', 'verify、copy 只处理这一个备份')
  .option('--to <destination>', 'copy 的目的地：服务器名、user@host 或本机目录（以 . / ~ 开头）')
  .option('--keep-days <n>', 'copy 目的地保留几天', '30')
  .action((action, spec, options) => withLog((out) => backup(action, resolveAnyServer(spec), {
    archive: options.archive, to: options.to, keepDays: Number(options.keepDays), out,
    resolveDestination: (to) => /^[.~/]/.test(to)
      ? { local: to.replace(/^~(?=\/|$)/, process.env.HOME ?? '~') }
      : { server: resolveAnyServer(to) },
  })))

program.command('provision').argument('<server>', '清单里的服务器名，或 user@host（要带 --domain）')
  .description('初始化或补齐服务器：Docker、Nginx、证书、ufw、SSH、swap、备份与校验定时器、出站限制；可重复执行')
  .option('--domain <domain>', '清单外的服务器要写域名')
  .option('--issue-cert', '域名已解析到这台服务器时签发证书')
  .option('--email <address>', '证书的联系邮箱')
  .option('--keep-password-login', '不关闭 SSH 密码登录')
  .option('--timezone <zone>', '时区，默认 Asia/Shanghai')
  .option('--swap <size>', 'swap 大小，默认 4G；0 不设置')
  .action((spec, options) => withLog(async (out) => {
    const server = resolveServer(spec, { domain: options.domain })
    const ready = await provision(server, { ...options, out })
    out.log(ready ? `\n✓ ${server.name} 已就绪` : `\n${server.name} 还有没就绪的项（上面标 ✗ 的），处理后再运行一次`)
  }))

program.command('migrate-server')
  .description('把站点从旧服务器搬到新服务器：--rehearse 演练不停机，不加是正式切换')
  .requiredOption('--from <server>', '旧服务器（清单里的名字、已停用的服务器或 user@host）')
  .requiredOption('--to <server>', '新服务器（清单里的名字，或 user@host 加 --domain）')
  .option('--domain <domain>', '--to 是清单外的服务器时它的域名')
  .option('--rehearse', '演练：旧服务器照常服务，用它此刻的备份在新服务器上部署')
  .option('--release <name>', '用新服务器上已有的这个发布，不构建本机 HEAD')
  .option('--accept-deletes <migrations>', '确认会删除数据的迁移，逗号分隔')
  .option('--rebuild', '同一提交已构建过也重新构建')
  .option('-y, --yes', '跳过确认')
  .action((options) => withLog((out) => migrateServer({
    from: resolveAnyServer(options.from), to: resolveServer(options.to, { domain: options.domain }),
    rehearse: Boolean(options.rehearse), release: options.release, accept: list(options.acceptDeletes),
    rebuild: options.rebuild, out, confirm: (message) => ask(options.yes, message),
  })))

program.command('doctor').argument('[servers]', '服务器，默认 all')
  .description('检查本机（Docker、ssh、rsync、curl）、服务器清单和每台服务器')
  .action((spec) => withLog(async (out) => {
    const problems = await localProblems()
    out.log(problems.length ? problems.map((problem) => `✗ ${problem}`).join('\n') : '✓ 本机：Docker、buildx、ssh、rsync、curl、git 正常')
    out.log('✓ 服务器清单正常')
    const healthy = await status(resolveTargets(spec ?? 'all'), { head: await headCommit(), log: out.log })
    if (problems.length || !healthy) process.exitCode = 1
  }))

function list(value) {
  return value ? String(value).split(',').map((item) => item.trim()).filter(Boolean) : []
}

async function ask(yes, message) {
  if (yes) return true
  if (!interactive) throw new Error(`${message}：非交互运行请确认后加 --yes`)
  return confirm({ message, default: false })
}

/** 有参数用参数，交互终端里提问，否则用 `fallback`；都没有时报出缺哪个参数。 */
async function choose(value, flag, prompt, fallback) {
  if (value !== undefined) return value
  if (interactive) return prompt()
  if (fallback !== undefined) return fallback
  throw new Error(`非交互运行需要 ${flag}`)
}

async function allow(flag, message) {
  if (flag) return
  if (!interactive) throw new Error(`${message}；非交互运行请确认后加参数重试`)
  if (!await confirm({ message: `${message}，继续？`, default: false })) throw new Error('已取消')
}

function hint(error) {
  return error instanceof Error ? error.message : String(error)
}

/** 每次运行写一份完整日志 output/deploy/<时间>.log。 */
async function withLog(action, { quiet = false } = {}) {
  assertInventory()
  const out = await openLog()
  try {
    await action(out)
  } catch (error) {
    out.write(`\n✗ ${hint(error)}\n`)
    throw error
  } finally {
    if (!quiet) out.log(`\n日志：${path.relative(repository, out.file)}`)
    await out.close()
  }
}

/** 删数据的迁移：交互时列出并要求输入 yes，非交互时拒绝（要 --accept-deletes）。 */
async function confirmDeletes(server, deletes) {
  if (!interactive) return false
  const answer = await input({ message: `${server.name} 上面列出的迁移会删除数据：${deletes.join(',')}\n输入 yes 继续部署，其他输入取消` })
  return answer === 'yes'
}

async function checkWorkingTree(options, building) {
  const changes = await trackedChanges()
  if (changes.length) {
    console.log(`  工作区有 ${changes.length} 个未提交改动：\n${changes.slice(0, 10).map((line) => `    ${line}`).join('\n')}` +
      (changes.length > 10 ? '\n    …' : ''))
    const effects = ['Cloud 只发布已提交的 HEAD，不含这些改动', building && '桌面安装包会带上这些改动']
    await allow(options.allowDirty, effects.filter(Boolean).join('；'))
  }
}

async function syncCommand(spec, options, out) {
  const { log } = out
  const head = await headCommit()
  const targets = resolveTargets(spec)
  log(`\n检查 ${targets.map((server) => server.name).join('、')} …`)
  const inspected = await inspect(targets, { head })
  const outdated = targets.filter((server) => {
    const { state } = inspected.get(server.name)
    const now = running(state)
    return state.reachable && !state.movedTo && (now.name ? now.commit !== head : options.includeNew)
  })
  for (const server of targets) {
    const { state } = inspected.get(server.name)
    const now = running(state)
    log(`  ${server.name.padEnd(10)} ${!state.reachable ? '连不上' : state.movedTo ? `站点已迁到 ${state.movedTo}，跳过` : !now.name ? '还没有部署过' : now.commit === head ? `已是 HEAD（${now.name}）` : `运行 ${now.name}，要更新`}`)
  }
  if (!outdated.length) { log('\n都已是本机 HEAD，没有要更新的。'); return }
  const unreachable = targets.filter((server) => !inspected.get(server.name).state.reachable)
  if (unreachable.length) log(`\n⚠ 连不上 ${unreachable.map((server) => server.name).join('、')}，这次跳过`)
  await checkWorkingTree(options, false)
  requireDeployable(outdated, inspected, log)
  const runtimeEnv = await planRuntimeEnv(outdated, log)
  if (!await ask(options.yes, `把 ${outdated.map((server) => server.name).join('、')} 更新到 HEAD ${head}？`)) throw new Error('已取消')
  const results = await releaseCloud({
    targets: outdated, mode: 'deploy', accept: list(options.acceptDeletes), out, confirmDeletes, rebuild: options.rebuild, inspected, runtimeEnv,
  })
  if (!summarize(results, log)) process.exitCode = 1
}

async function releaseCommand(options, out) {
  const { log } = out
  const last = await readLastAnswers()
  const staged = await stagedRelease().catch(() => ({ targets: [], version: undefined }))
  const primary = primaryServer()

  // ── 1. 发布什么
  let cloudMode = options.cloud, electronMode = options.electron
  if (cloudMode === undefined && electronMode === undefined) {
    if (!interactive) throw new Error('非交互运行至少需要 --cloud 或 --electron')
    const picked = await checkbox({
      message: '要发布什么', required: true,
      choices: [
        { name: 'Cloud', value: 'cloud', checked: last.cloudMode !== 'skip' },
        { name: 'Electron', value: 'electron', checked: last.electronMode !== 'skip' },
      ],
    })
    cloudMode = picked.includes('cloud') ? undefined : 'skip'
    electronMode = picked.includes('electron') ? undefined : 'skip'
  } else {
    cloudMode ??= 'skip'
    electronMode ??= 'skip'
  }
  if (cloudMode !== 'skip') cloudMode = await choose(cloudMode, '--cloud', () => select({
    message: 'Cloud',
    choices: [
      { name: '构建并部署', value: 'deploy' },
      { name: '构建并上传，不切换', value: 'upload' },
      { name: '只构建，不上传', value: 'build' },
    ],
    default: ['deploy', 'upload', 'build'].includes(last.cloudMode) ? last.cloudMode : 'deploy',
  }))
  if (electronMode !== 'skip') electronMode = await choose(electronMode, '--electron', () => select({
    message: 'Electron 做什么',
    choices: [
      { name: '构建并发布当前标签到 GitHub Releases', value: 'release' },
      { name: '只构建，不上传', value: 'build' },
      { name: `发布已构建的 ${staged.version ?? ''}`.trim(), value: 'upload', disabled: !staged.version && '没有已构建的安装包' },
      { name: '只调整灰度（不构建）', value: 'rollout' },
    ],
    default: ['release', 'build', 'rollout'].includes(last.electronMode) ? last.electronMode : 'release',
  }))
  if (cloudMode === 'skip' && electronMode === 'skip') throw new Error('没有要发布的部分')

  const building = electronMode === 'release' || electronMode === 'build'
  const uploading = electronMode === 'release' || electronMode === 'upload'
  const rollingOut = electronMode === 'rollout'
  if (!rollingOut && (options.rollout || options.minimum || options.rolloutVersion))
    throw new Error('请使用 --electron rollout 单独调整客户端灰度')
  const shipping = cloudMode === 'deploy' || cloudMode === 'upload'
  let targets = []
  if (cloudMode !== 'skip') {
    const spec = options.host ?? process.env.SOLIPAW_DEPLOY_HOST
    if (!spec && !servers.length)
      throw new Error('请先配置本机服务器清单或 SOLIPAW_DEPLOY_SERVERS，也可用 --host 和 --domain 指定目标。')
    targets = spec ? resolveTargets(spec, { domain: options.domain }) : await choose(undefined, '--host', async () => {
      const picked = await checkbox({
        message: cloudMode === 'build' ? '按哪些服务器的站点地址构建' : '部署到哪些服务器', required: true,
        choices: servers.map((server) => ({
          name: `${describeServer(server)} ${server.role}${server.primary ? ' · primary' : ''}`, value: server.name,
          checked: (last.servers ?? [primary?.name]).includes(server.name),
        })),
      })
      return resolveTargets(picked.join(','))
    }, primary ? [primary] : undefined)
  }
  // 灰度写桌面客户端连的那台（primary）的数据库。
  const desktopServer = rollingOut ? primary : undefined
  if (rollingOut && !desktopServer) throw new Error('服务器清单里没有 primary：灰度写它的数据库')

  // ── 2. 检查本机与服务器：任何一项不过就停，不让十几分钟的构建白跑
  log('\n检查环境…')
  if (cloudMode !== 'skip' || building) {
    await checkWorkingTree(options, building)
    const { branch, ahead } = await branchState()
    if (branch !== 'main' || ahead !== 0)
      await allow(options.allowUnpushed, branch !== 'main' ? `当前在 ${branch} 分支，不是 main`
        : ahead === null ? 'main 没有上游分支' : `main 有 ${ahead} 个提交还没推送`)
  }
  if (cloudMode !== 'skip') {
    const problems = await localProblems()
    if (problems.length) throw new Error(problems.join('；'))
    log('  本机 Docker、ssh、rsync、curl 正常')
  }
  const head = await headCommit()
  let inspected, runtimeEnv
  if (shipping) {
    inspected = await inspect(targets, { head })
    requireDeployable(targets, inspected, log)
    // 只有切换时才补 runtime.env；只上传时新发布还不用它。
    if (cloudMode === 'deploy') runtimeEnv = await planRuntimeEnv(targets, log)
  }
  if (desktopServer) {
    if (!await sshReachable(desktopServer.host)) throw new Error(`SSH 连不上 ${desktopServer.host}`)
    log(`  SSH ${describeServer(desktopServer)} 正常`)
  }
  if (uploading) {
    // 桌面的发行文件路径由 contracts 的构建产物派生。
    const { GH_TOKEN: _token, GITHUB_TOKEN: _github, ...buildEnv } = process.env
    await capture('pnpm', ['--filter', '@solipaw/contracts', 'build'], { env: buildEnv })
  }
  let current = null
  if (rollingOut) {
    log('  读取线上灰度设置…')
    try {
      current = await readRollout(desktopServer.host, out.write)
      log(`  线上灰度：${describeRollout(current)}`)
    } catch (error) {
      if (!(error instanceof RolloutUnavailableError && cloudMode === 'deploy' && targets.includes(desktopServer))) throw error
      log(`  ${error.message}；本次先部署 Cloud，部署后再读`)
    }
  }
  let mirror = false
  if (building) {
    const configured = process.env.ELECTRON_MIRROR || process.env.npm_config_electron_mirror
    if (configured) log(`  Electron 镜像：${configured}`)
    else mirror = await choose(options.mirror, '--mirror 或 --no-mirror', () => confirm({
      message: '没有设置 Electron 下载镜像（从 GitHub 下载容易卡住），这次用国内镜像 npmmirror？',
      default: last.mirror ?? true,
    }), true)
  }

  // ── 3. 桌面端版本与平台
  let version, desktopTargets, previous
  if (building) {
    previous = await currentVersion()
    const bump = (value, kind) => nextVersion(value, { bump: kind })
    if (uploading && options.electronVersion && options.electronVersion !== 'current')
      throw new Error('发布时使用已推送标签的版本号。请先用 --electron build 构建新版本并提交版本号')
    const spec = uploading ? 'current' : await choose(options.electronVersion, '--electron-version', async () => {
      const choices = []
      for (const choice of versionChoices(previous, bump)) {
        const label = choice.value === 'current' ? `${choice.version}（沿用当前版本）` : `${choice.version}（${choice.value}）`
        choices.push({ name: label, value: choice.value })
      }
      choices.push({ name: '自定义…', value: 'custom' })
      const picked = await select({ message: `版本（当前 ${previous}）`, choices })
      if (picked !== 'custom') return picked
      return input({
        message: '版本号',
        validate: (value) => !isVersion(value) || compareVersions(value, previous) <= 0 ? `需要高于 ${previous} 的 x.y.z`
          : true,
      })
    })
    version = ['patch', 'minor', 'major'].includes(spec) ? bump(previous, spec)
      : spec === 'current' ? previous : nextVersion(previous, { version: spec })
    desktopTargets = options.targets ? normalizeTargets(options.targets.split(',')) : await choose(undefined, '--targets', () => checkbox({
      message: '平台', required: true,
      choices: allTargets.map((id) => ({ name: localTargets[id].label, value: id, checked: (last.targets ?? allTargets).includes(id) })),
    }), allTargets)
  } else if (electronMode === 'upload') {
    version = staged.version
    if (!version) throw new Error('没有已构建的安装包')
    if (await currentVersion() !== version) throw new Error(`apps/electron/package.json 的版本与暂存的 ${version} 不一致`)
    desktopTargets = options.targets ? normalizeTargets(options.targets.split(',')) : staged.targets
  }

  let publisher
  if (uploading) {
    publisher = await import('../../apps/electron/scripts/publish-github.mjs')
    await publisher.verifyReleaseTag(version, capture)
  }

  // ── 4. 放量
  let action, minimum, patch = null, rolloutVersion
  if (rollingOut) {
    rolloutVersion = await choose(
      options.rolloutVersion ?? (options.rollout === 'withdraw' ? current?.candidate ?? undefined : undefined), '--rollout-version', async () => {
        const known = [...new Set([current?.candidate, current?.latest].filter((value) =>
          value && (!current?.stable || compareVersions(value, current.stable) > 0)))]
        const choices = known.map((value) => ({
          name: value === current?.candidate ? `${value}（当前灰度）` : `${value}（GitHub 最新正式版）`, value,
        }))
        if (current?.candidate) choices.push({ name: `撤下灰度 ${current.candidate}`, value: 'withdraw' })
        choices.push({ name: '其他已发布的版本…', value: 'custom' })
        const picked = await select({ message: '放量哪个版本', choices })
        if (picked === 'withdraw') {
          action = { kind: 'withdraw' }
          return current.candidate
        }
        return picked === 'custom' ? input({ message: '版本号', validate: (value) => isVersion(value) || '格式为 x.y.z' }) : picked
      })
    if (!isVersion(rolloutVersion)) throw new Error(`版本号 ${rolloutVersion} 的格式为 x.y.z`)
    action ??= options.rollout ? parseRolloutAction(options.rollout) : await choose(undefined, '--rollout', async () => {
      const kind = await select({
        message: `${rolloutVersion} 怎么放量`,
        choices: [
          { name: '灰度（按比例）', value: 'percent' },
          { name: '只给优先设备（比例 0）', value: 'early' },
          { name: '全量（设为稳定版本）', value: 'full' },
          ...(current?.candidate ? [{ name: '撤下灰度版本', value: 'withdraw' }] : []),
          { name: '不改', value: 'none' },
        ],
        default: last.rolloutKind,
      })
      if (kind !== 'percent') return { kind }
      const preset = await select({
        message: '灰度比例',
        choices: [...percentPresets.map((value) => ({ name: `${value}%`, value })), { name: '自定义…', value: 'custom' }],
        default: percentPresets.includes(last.percent) ? last.percent : 5,
      })
      const percent = preset !== 'custom' ? preset : await number({ message: '灰度比例（1–100）', min: 1, max: 100, required: true })
      return { kind, percent }
    })
    minimum = options.minimum !== undefined ? parseMinimum(options.minimum) : await choose(undefined, '--minimum', async () => {
      const picked = await select({
        message: '最低可用版本',
        choices: [
          { name: `不改（${current?.minimum ?? '不限制'}）`, value: 'keep' },
          ...(current?.minimum ? [{ name: '清除', value: 'none' }] : []),
          { name: '设为…', value: 'set' },
        ],
      })
      if (picked !== 'set') return parseMinimum(picked)
      return input({ message: '最低可用版本', validate: (value) => isVersion(value) || '格式为 x.y.z' })
    }, undefined)
    patch = rolloutPatch(action, rolloutVersion, minimum)
    if (current) {
      const problems = rolloutProblems(current, patch)
      if (problems.length) throw new Error(`放量设置不成立：\n  ${problems.join('\n  ')}`)
    }
  }

  // ── 5. 摘要
  log('\n发布计划：')
  if (cloudMode !== 'skip') {
    const verb = { deploy: '构建并部署', upload: '构建并上传（不切换）', build: '只构建' }[cloudMode]
    log(`  Cloud      ${verb} HEAD ${head}`)
    for (const server of targets) {
      const now = inspected ? running(inspected.get(server.name).state).name : undefined
      log(`           ${describeServer(server)} ${server.url}${now ? `，现在 ${now}` : ''}`)
      const added = runtimeEnv?.get(server.name)?.add ?? []
      if (added.length) log(`             切换前在 runtime.env 补上 ${added.map((item) => item.key).join('、')}`)
    }
  }
  if (building) {
    log(`  Electron ${previous === version ? `${version}（沿用）` : `${previous} → ${version}`}，` +
      `${desktopTargets.map((id) => localTargets[id].label).join('、')}${mirror ? '，用 npmmirror 镜像' : ''}`)
  }
  if (uploading) {
    const kind = desktopTargets.length === allTargets.length ? '最新正式版' : '预发布版'
    log(`  GitHub Releases  desktop-v${version}（${kind}） ${desktopTargets.join('、')}`)
  }
  if (rollingOut) {
    log(`  灰度     ${describeServer(desktopServer)}，现在：${current ? describeRollout(current) : '部署 Cloud 后再读'}`)
    const change = [describeAction(action, rolloutVersion)]
    if (minimum !== undefined) change.push(minimum ? `最低可用版本设为 ${minimum}` : '清除最低可用版本')
    log(`           改为：${change.join('，')}`)
    if (current && patch) log(`           之后：${describeRollout(applyPatch(current, patch))}`)
  }
  if (options.dryRun) {
    log('\n--dry-run：只检查与打印计划，没有执行。')
    return
  }
  if (!options.yes) {
    if (!interactive) throw new Error('非交互运行需要 --yes 确认执行')
    if (!await confirm({ message: '确认开始？', default: false })) throw new Error('已取消')
  }
  await saveLastAnswers({
    cloudMode, electronMode, servers: targets.length ? targets.map((server) => server.name) : last.servers,
    targets: desktopTargets ?? last.targets, mirror, percent: action?.percent ?? last.percent, rolloutKind: action?.kind ?? last.rolloutKind,
  })

  // ── 6. 执行
  const env = { ...process.env, ...(mirror ? mirrors : {}) }
  const started = Date.now()
  if (cloudMode !== 'skip') {
    log('\n━━ Cloud')
    const results = await releaseCloud({
      targets, mode: cloudMode, accept: list(options.acceptDeletes), out, confirmDeletes, rebuild: options.rebuild, inspected, runtimeEnv,
    })
    if (!summarize(results, log)) throw new Error('Cloud 没有全部完成，后面的步骤不再执行')
  }
  if (building) {
    log('\n━━ 构建并校验桌面端')
    await buildDesktop({ version, targets: desktopTargets, env, run: out.run, log })
  }
  if (uploading) {
    log('\n━━ 发布到 GitHub Releases')
    await publisher.publishDesktop({ version, targets: desktopTargets, capture, log })
  }
  if (rollingOut && patch) {
    log('\n━━ 灰度')
    try {
      if (!current) {
        current = await readRollout(desktopServer.host, out.write)
        log(`  线上灰度：${describeRollout(current)}`)
        const problems = rolloutProblems(current, patch)
        if (problems.length) throw new Error(problems.join('；'))
      }
      const next = await writeRollout(desktopServer.host, patch, out.write)
      log(`  已更新：${describeRollout(next)}`)
      const webURL = (process.env.SOLIPAW_WEB_URL || desktopServer.url).replace(/\/$/, '')
      log(`  核对 ${webURL} 的更新清单…`)
      const results = await verifyOffers(webURL, next, log)
      for (const item of results) {
        const expected = item.expect.exactly ?? `≤ ${item.expect.atMost}`
        log(`  ${item.ok ? '✓' : '✗'} ${item.inside ? '灰度内' : '灰度外'} ${item.targetId.padEnd(12)} 拿到 ${item.version}（应为 ${expected}）`)
      }
      if (results.some(({ ok }) => !ok)) {
        log('  ⚠ 有平台拿到的版本与设置不符，检查后台“灰度发布”与 GitHub 发布清单')
        process.exitCode = 1
      }
    } catch (error) {
      throw new Error(`${hint(error)}\n用 pnpm run deploy 选“只调整灰度”重试`)
    }
  }
  log(`\n完成，用时 ${Math.round((Date.now() - started) / 60_000)} 分钟。`)
}

program.parseAsync().catch((error) => {
  if (error?.name === 'ExitPromptError') {
    console.error('\n已取消。')
    process.exitCode = 130
    return
  }
  console.error(`\n✗ ${hint(error)}`)
  process.exitCode = 1
})
