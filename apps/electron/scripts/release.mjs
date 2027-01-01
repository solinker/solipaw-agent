import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'
import { freeMacBuildEnvironment } from './mac-signing.cjs'

/**
 * 桌面端发版的各个步骤：在一台 Mac 上构建四个平台、暂存、离线校验，交给 GitHub Releases 发布。
 * 入口是根目录的 `pnpm run deploy`（scripts/deploy），这里只提供步骤，不直接执行。
 */
export const desktopDirectory = fileURLToPath(new URL('..', import.meta.url))
export const stagingRoot = path.join(desktopDirectory, 'release-artifacts')
const defaultWebURL = 'https://solipaw.com'
const packagePath = path.join(desktopDirectory, 'package.json')

/** better-sqlite3 自带各平台预编译，NSIS、AppImage 与 deb 由 electron-builder 直接生成，所以一台 Mac 能打全部平台。 */
export const localTargets = {
  'darwin-arm64': {
    platform: 'darwin', arch: 'arm64', flag: '--mac', manifest: 'latest-mac.yml', label: 'macOS arm64',
    installers: /\.(?:dmg|zip)(?:\.blockmap)?$/,
  },
  'darwin-x64': {
    platform: 'darwin', arch: 'x64', flag: '--mac', manifest: 'latest-mac.yml', label: 'macOS x64',
    installers: /\.(?:dmg|zip)(?:\.blockmap)?$/,
  },
  'win32-x64': {
    platform: 'win32', arch: 'x64', flag: '--win', manifest: 'latest.yml', label: 'Windows x64',
    installers: /\.exe(?:\.blockmap)?$/,
  },
  'linux-x64': {
    platform: 'linux', arch: 'x64', flag: '--linux', manifest: 'latest-linux.yml', label: 'Linux x64',
    installers: /\.(?:AppImage|deb)$/,
  },
}
export const allTargets = Object.keys(localTargets)

/** 固定顺序、去重并拒绝未知平台，保证清单与日志稳定。 */
export function normalizeTargets(targets) {
  if (!targets.length || new Set(targets).size !== targets.length || targets.some((id) => !localTargets[id]))
    throw new Error(`平台只能是不重复的 ${allTargets.join('、')}`)
  return allTargets.filter((id) => targets.includes(id))
}

export async function stageArtifacts(releaseDirectory, root, targetId) {
  const target = localTargets[targetId]
  if (!target) throw new Error(`未知平台 ${targetId}`)
  const folder = path.join(root, `desktop-${targetId}`)
  await rm(folder, { recursive: true, force: true })
  await mkdir(folder, { recursive: true })
  const names = (await readdir(releaseDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() &&
      (target.installers.test(entry.name) || entry.name === target.manifest || entry.name === 'distribution-audit.json'))
    .map((entry) => entry.name)
  if (!names.includes(target.manifest) || !names.includes('distribution-audit.json'))
    throw new Error(`${releaseDirectory} 中缺少 ${target.manifest} 或 distribution-audit.json，请确认 ${targetId} 打包成功`)
  for (const name of names) await copyFile(path.join(releaseDirectory, name), path.join(folder, name))
  return names.sort()
}

/** `bump`：patch、minor、major；`version`：指定更高的版本；都没有时沿用当前版本。 */
export function nextVersion(current, { bump, version }) {
  if (version) {
    if (!semver.valid(version) || semver.prerelease(version)) throw new Error(`版本号 ${version} 的格式为 1.2.3`)
    if (!semver.gt(version, current)) throw new Error(`版本 ${version} 必须高于当前版本 ${current}`)
    return version
  }
  return bump ? semver.inc(current, bump) : current
}

/** Rewrite only the top-level "version" field so the rest of package.json keeps its formatting. */
export function withVersion(packageJson, version) {
  const pattern = /^(\s*"version":\s*")[^"]+(")/m
  if (!pattern.test(packageJson)) throw new Error('package.json 中没有 version 字段')
  return packageJson.replace(pattern, `$1${version}$2`)
}

export async function currentVersion() {
  return JSON.parse(await readFile(packagePath, 'utf8')).version
}

async function writeVersion(version) {
  const text = await readFile(packagePath, 'utf8')
  if (JSON.parse(text).version !== version) await writeFile(packagePath, withVersion(text, version))
}

/** 上次构建暂存的平台与版本（读各平台的更新清单）；暂存目录每次构建前清空，所以只会有一个版本。 */
export async function stagedRelease(root = stagingRoot) {
  const folders = new Set(await readdir(root).catch(() => []))
  const targets = allTargets.filter((id) => folders.has(`desktop-${id}`))
  const versions = new Set()
  for (const id of targets) {
    const text = await readFile(path.join(root, `desktop-${id}`, localTargets[id].manifest), 'utf8').catch(() => '')
    const match = /^version:\s*['"]?([^'"\s]+)/m.exec(text)
    if (match) versions.add(match[1])
  }
  if (versions.size > 1) throw new Error(`${path.relative(desktopDirectory, root)} 里混有多个版本：${[...versions].join('、')}`)
  return { targets, version: [...versions][0] }
}

const credentialVariable = /^(?:CSC_|WIN_CSC_|APPLE_|AI_CATALOG_SIGNING_)/

/** 每个平台的 electron-builder 环境：macOS ad-hoc、Windows 不签名、Linux 不签名，均不带任何签名凭据。 */
export function targetBuildEnvironment(targetId, env, output) {
  const target = localTargets[targetId]
  const {
    SOLIPAW_RELEASE_BUILD: _release, SOLIPAW_WINDOWS_SIGNING: _windows, SOLIPAW_MAC_SIGNING: _mac, ...rest
  } = Object.fromEntries(Object.entries(env).filter(([name]) => !credentialVariable.test(name)))
  const base = {
    ...rest,
    SOLIPAW_WEB_URL: env.SOLIPAW_WEB_URL || defaultWebURL,
    SOLIPAW_RELEASE_PLATFORM: target.platform,
    SOLIPAW_RELEASE_ARCH: target.arch,
    SOLIPAW_RELEASE_OUTPUT: output,
    CSC_IDENTITY_AUTO_DISCOVERY: 'false',
  }
  if (target.platform === 'darwin') return freeMacBuildEnvironment(base)
  return {
    ...base, SOLIPAW_RELEASE_BUILD: '1', ...(target.platform === 'win32' ? { SOLIPAW_WINDOWS_SIGNING: 'unsigned' } : {}),
  }
}

export function builderArguments(targetId) {
  const target = localTargets[targetId]
  return ['exec', 'electron-builder', '--config', 'electron-builder.config.cjs', target.flag, `--${target.arch}`, '--publish', 'never']
}

/** 默认的子进程执行：输出直接交给终端。scripts/deploy 传入自己的版本，把输出同时写进日志。 */
export function runInherit(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options })
    child.on('error', reject)
    child.on('close', (code, signal) => code === 0 ? resolve()
      : reject(new Error(`${command} ${args.slice(0, 3).join(' ')} 失败：${signal ?? code}`)))
  })
}

async function printInstallers(root, targetIds, log) {
  for (const targetId of targetIds) {
    const folder = path.join(root, `desktop-${targetId}`)
    for (const name of (await readdir(folder)).filter((name) => localTargets[targetId].installers.test(name) && !name.endsWith('.blockmap')))
      log(`  ${targetId}  ${name}  ${((await stat(path.join(folder, name))).size / 1_000_000).toFixed(1)} MB`)
  }
}

/** 开发服务器会重写 out/。所有平台只读取本轮发行独占的编译产物。 */
export async function compileReleaseBundle(output, env, run) {
  const bundle = path.join(output, 'out')
  const buildEnv = { ...env, SOLIPAW_WEB_URL: env.SOLIPAW_WEB_URL || defaultWebURL }
  await run('pnpm', ['build', '--outDir', bundle], { cwd: desktopDirectory, env: buildEnv })
  const main = await readFile(path.join(bundle, 'main/index.js'))
  return {
    ...buildEnv,
    SOLIPAW_RELEASE_BUNDLE: bundle,
    SOLIPAW_RELEASE_MAIN_SHA256: createHash('sha256').update(main).digest('hex'),
  }
}

/** 各平台并行打包，全部退出后再统一校验。 */
export async function packageReleaseTargets({ targets, output, env, run, log, onBuilt }) {
  const results = await Promise.allSettled(targets.map(async (id) => {
    const directory = path.join(output, id)
    log(`[${id}] 开始打包 → ${path.relative(desktopDirectory, directory)}`)
    await run('pnpm', builderArguments(id), {
      cwd: desktopDirectory, env: targetBuildEnvironment(id, env, directory),
    }, id)
    log(`[${id}] 打包完成`)
    await onBuilt(id, directory)
  }))
  const failures = results.flatMap((result, index) => result.status === 'rejected'
    ? [`[${targets[index]}] ${result.reason instanceof Error ? result.reason.message : result.reason}`]
    : [])
  if (failures.length) throw new Error(`桌面端构建未完成，未发布清单：\n${failures.join('\n')}`)
}

/** 只有整轮产物校验通过后才让“上传已构建的”看到暂存目录。 */
export async function stageDesktopRelease({ version, targets, output, staging, env, run, log }) {
  // contracts 由 deps 构建，不能在 deploy 命令启动时就加载。
  const { validateReleaseArtifacts } = await import('./release-artifacts.mjs')
  const pending = path.join(output, 'staged')
  await packageReleaseTargets({
    targets, output, env, run, log,
    async onBuilt(id, directory) {
      const names = await stageArtifacts(directory, pending, id)
      log(`[${id}] 已暂存：${names.join(', ')}`)
    },
  })
  await validateReleaseArtifacts(pending, version, true, targets, 'unsigned', 'adhoc')
  if (await currentVersion() !== version) throw new Error(`apps/electron/package.json 的版本不是 ${version}`)
  await rename(pending, staging)
  await printInstallers(staging, targets, log)
}

export async function buildDesktop({ version, targets, env = process.env, run = runInherit, log = console.log }) {
  if (process.platform !== 'darwin') throw new Error('桌面端发版需要在 Mac 上执行（macOS 包只能在 macOS 上签名打包）')
  targets = normalizeTargets(targets)
  const { GH_TOKEN: _token, GITHUB_TOKEN: _github, AI_CATALOG_SIGNING_KEY: _catalog, ...buildEnv } = env
  await writeVersion(version)
  log(`构建桌面端 ${version}：${targets.join(', ')}（macOS ad-hoc、Windows 不签名、Linux 不签名）`)
  // 主进程在运行时加载工作区包的 dist，只构建其中一部分会把旧代码打进安装包。
  await run('pnpm', ['deps'], { cwd: desktopDirectory, env: buildEnv })
  const output = path.join(desktopDirectory, 'release')
  // Each audited output directory may hold exactly one build, and the staging root only this version.
  await rm(output, { recursive: true, force: true })
  await rm(stagingRoot, { recursive: true, force: true })
  const packageEnv = await compileReleaseBundle(output, buildEnv, run)
  await stageDesktopRelease({ version, targets, output, staging: stagingRoot, env: packageEnv, run, log })
}
