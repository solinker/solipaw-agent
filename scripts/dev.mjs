import { developmentCatalogKeys } from './ai-catalog-keys.mjs'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { hostAddress, sshOptions } from './deploy/ssh.mjs'
import { checkPort, serve } from './dev-processes.mjs'
import { adminTunnelOrigin, choose, localOrigin, cloudConfig } from './dev-targets.mjs'
import { readPrivateEnv } from './private-config.mjs'
import { databaseTunnelPort } from '../apps/cloud/scripts/lib/development-environment.ts'
import { setupLocal } from './setup-local.mjs'

const root = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const databaseTunnelOrigin = 'tcp://127.0.0.1:' + databaseTunnelPort

function nextDev(app, origin, env) {
  const { hostname, port } = new URL(origin)
  return {
    name: app,
    cwd: path.join(root, app === 'admin' ? 'apps/cloud/admin' : 'apps/cloud'),
    args: [
      require.resolve('next/dist/bin/next'),
      'dev',
      '--hostname',
      hostname.replace(/^\[|\]$/g, ''),
      '--port',
      port,
    ],
    env,
  }
}

function sshTunnel(server, kind, env) {
  const database = kind === 'database'
  const tunnel = database ? server.databaseTunnel : server.adminTunnel
  const origin = database ? databaseTunnelOrigin : adminTunnelOrigin
  const identity = database
    ? env.SOLIPAW_DATABASE_SSH_KEY || path.join(homedir(), '.ssh', 'solipaw-db-ed25519')
    : env.SOLIPAW_ADMIN_SSH_KEY || path.join(homedir(), '.ssh', 'solipaw-admin-ed25519')
  if (!path.isAbsolute(identity)) throw new Error('SSH 私钥需要使用绝对路径。')
  return {
    name: database ? '正式库 SSH 隧道' : 'Admin SSH 隧道',
    kind,
    command: 'ssh',
    origin,
    env,
    args: [
      ...sshOptions(env),
      '-nNT',
      '-i',
      identity,
      '-o',
      'ForwardAgent=no',
      '-o',
      'ForwardX11=no',
      '-o',
      'PermitLocalCommand=no',
      '-o',
      'IdentitiesOnly=yes',
      '-o',
      'PreferredAuthentications=publickey',
      '-o',
      'StrictHostKeyChecking=yes',
      '-o',
      'ExitOnForwardFailure=yes',
      '-o',
      'ForkAfterAuthentication=no',
      '-o',
      'ControlMaster=no',
      '-o',
      'ControlPath=none',
      '-L',
      `${new URL(origin).host}:127.0.0.1:${tunnel.port}`,
      `${tunnel.user}@${hostAddress(server.host)}`,
    ],
  }
}

// Never forward Cloud signing identities, storage credentials or OAuth secrets
// to Electron, the Admin UI, SSH tunnels or workspace builds.
const cloudOnly = [
  'AI_CATALOG_SIGNING_',
  'LAUNCH_SIGNING_',
  'BROWSER_GUEST_SIGNING_',
  'BROWSER_LEASE_SIGNING_',
  'CLOUD_S3_',
  'AWS_',
  'ALIYUN_CAPTCHA_',
  'DEV_ADMIN_',
  'ADMIN_PASSWORD',
  'RESEND_API_KEY',
  'GOOGLE_CLIENT_SECRET',
  'GITHUB_CLIENT_SECRET',
]

function sharedEnvironment(env, { forCloud = false } = {}) {
  const shared = { ...env }
  for (const key of [
    'GH_TOKEN',
    'GITHUB_TOKEN',
    'DATABASE_URL',
    'DATABASE_NAME',
    'DATABASE_USER',
    'DATABASE_PASSWORD',
    'PAYLOAD_SECRET',
    'POSTGRES_PASSWORD',
    'PAYLOAD_DROP_DATABASE',
    'ADMIN_WEB_ORIGIN',
    'ADMIN_WEB_PUBLIC_ORIGIN',
    'ADMIN_PUBLIC_ORIGIN',
    'SOLIPAW_WEB_URL',
    'NEXT_PUBLIC_SERVER_URL',
    'SOLIPAW_DEV_SCOPE',
    'SOLIPAW_DEV_EXISTING_DATABASE',
  ])
    delete shared[key]
  for (const key of Object.keys(shared)) {
    if (key.startsWith('PG') || (!forCloud && cloudOnly.some((prefix) => key.startsWith(prefix))))
      delete shared[key]
  }
  return shared
}

export async function services({ apps, api, cloud: target }, config, env = process.env) {
  const shared = { ...sharedEnvironment(env), NODE_ENV: 'development' }
  const tunnels = []
  const jobs = []
  const existing = target?.kind === 'database'
  if (existing) tunnels.push(sshTunnel(target.server, 'database', shared))
  const cloud =
    target && target.kind !== 'remote'
      ? nextDev('cloud', config.origin, {
          ...sharedEnvironment(env, { forCloud: true }),
          NODE_ENV: 'development',
          NEXT_PUBLIC_SERVER_URL: config.origin,
          DATABASE_URL: config.databaseURL,
          PAYLOAD_SECRET: config.secret,
          PAYLOAD_DROP_DATABASE: 'false',
          SOLIPAW_DEV_EXISTING_DATABASE: existing ? '1' : '0',
        })
      : null
  if (api) {
    const follow = api.kind === 'follow'
    const remote = api.kind === 'remote'
    if (remote) tunnels.push(sshTunnel(api.server, 'admin', shared))
    const origin = follow ? config.origin : remote ? adminTunnelOrigin : api.origin
    const scope = follow
      ? config.databaseIdentity
      : createHash('sha256')
          .update(JSON.stringify([api.kind, api.server?.name, api.publicOrigin, origin]))
          .digest('hex')
          .slice(0, 16)
    jobs.push(
      nextDev('admin', api.address, {
        ...shared,
        ADMIN_WEB_ORIGIN: origin,
        ADMIN_WEB_PUBLIC_ORIGIN: follow ? origin : api.publicOrigin,
        ADMIN_PUBLIC_ORIGIN: api.address,
        SOLIPAW_DEV_SCOPE: scope,
      })
    )
  }
  if (apps.includes('electron')) {
    // Standalone Electron uses its existing development profile. A selected Cloud
    // target gets the original per-database profile and an explicit service origin.
    const electron = { ...shared, SOLIPAW_WEB_URL: config?.origin ?? 'http://localhost:3000' }
    jobs.push({
      name: 'Electron',
      args: [
        path.join(
          path.dirname(require.resolve('electron-vite/package.json')),
          'bin/electron-vite.js'
        ),
        'dev',
        '--no-clearScreen',
        ...(config ? ['--', '--user-data-dir=' + config.desktopDirectory] : []),
      ],
      cwd: path.join(root, 'apps/electron'),
      env: electron,
    })
  }
  return { cloud, jobs, tunnels, publicCloud: target?.kind === 'remote' ? config.origin : null }
}

export function buildTargets({ apps, cloud }) {
  const packages = new Set(apps)
  if (cloud?.kind === 'remote') packages.delete('cloud')
  else if (cloud) packages.add('cloud')
  return Array.from(packages, (app) => `--filter=@solipaw/${app}^...`)
}

export async function checkPorts({ cloud, api }, origin) {
  const listeners = [
    origin,
    api?.address,
    api?.kind === 'remote' && adminTunnelOrigin,
    cloud?.kind === 'database' && databaseTunnelOrigin,
  ].filter(Boolean)
  const ports = new Set()
  for (const address of [...listeners, api?.origin].filter(Boolean)) {
    const { port } = new URL(address)
    if (ports.has(port)) throw new Error(`本机 Cloud、Admin 和 SSH 隧道不能共用端口 ${port}。`)
    ports.add(port)
  }
  // SSH owns its bind check immediately before spawn, after building the apps.
  await Promise.all([origin, api?.address].filter(Boolean).map(checkPort))
}

export async function prepare(selection) {
  const { cloud, api } = selection
  let config = null
  if (cloud?.kind !== 'test') {
    if (cloud)
      config = cloudConfig(
        cloud,
        cloud.kind === 'database' ? readPrivateEnv('devDatabase') : undefined
      )
    await checkPorts(selection, cloud?.kind === 'database' && config.origin)
  }
  const targets = buildTargets(selection)
  if (targets.length) {
    console.log('正在构建工作区依赖…')
    await promisify(execFile)(
      process.execPath,
      [require.resolve('turbo'), 'run', 'build', ...targets],
      {
        cwd: root,
        env: sharedEnvironment(process.env),
      }
    ).catch((error) => {
      console.error(error.stdout)
      throw error
    })
  }
  if (cloud?.kind === 'test') {
    config = await setupLocal({
      dependenciesBuilt: true,
      beforeSetup: (_database, url) => checkPorts(selection, localOrigin(url.href)),
    })
  }
  if (cloud?.kind === 'database')
    console.log('正式库经 SSH 连接，跳过建库、迁移、种子和后台维护。操作会影响真实数据。')
  if (config) console.log(`Cloud → ${config.origin}`)
  if (api) {
    const destination =
      api.kind === 'remote'
        ? `SSH 隧道 → ${api.publicOrigin}`
        : api.kind === 'follow'
          ? config.origin
          : api.origin
    console.log(`Admin → ${api.address}  API → ${destination}`)
  }
  const plan = await services(selection, config)
  if (cloud?.kind === 'test' && plan.cloud && !plan.cloud.env.AI_CATALOG_SIGNING_KEY) {
    const keys = developmentCatalogKeys()
    plan.cloud.env.AI_CATALOG_SIGNING_KEY = keys.secret
    const desktop = plan.jobs.find(job => job.name === 'Electron')
    if (desktop) desktop.env.AI_CATALOG_PUBLIC_KEY = keys.publicKey
  }
  return plan
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (!process.stdin.isTTY || !process.stdout.isTTY)
      throw new Error('请在交互式终端运行 pnpm dev。')
    const selection = await choose()
    if (selection) await serve(await prepare(selection))
    else console.log('已取消启动。')
  } catch (error) {
    if (error.name === 'ExitPromptError') console.log('已取消启动。')
    else {
      console.error(
        error.code === 'ERR_INVALID_URL' ? '环境地址格式不正确，请检查配置。' : error.message
      )
      process.exitCode = 1
    }
  }
}
