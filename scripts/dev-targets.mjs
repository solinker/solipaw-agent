import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { checkbox, confirm, select } from '@inquirer/prompts'
import { configFile, validateDevDatabase } from './private-config.mjs'
import { databaseTunnelPort } from '../apps/cloud/scripts/lib/development-environment.ts'
import { developmentDesktopDirectory, developmentEnvironment } from './setup-local.mjs'

export const adminTunnelOrigin = 'http://127.0.0.1:13100'
const productionCloud = 'http://127.0.0.1:3100'
const projects = [
  { value: 'electron', name: 'Electron · 本地工作台', checked: true },
  { value: 'cloud', name: 'Cloud · 用户控制台与 API' },
  { value: 'admin', name: 'Admin · 运营后台' },
]

export function localOrigin(value) {
  const url = URL.parse(value)
  if (
    !url ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.protocol !== 'http:' ||
    !url.port ||
    url.href !== url.origin + '/'
  )
    throw new Error('本机 Cloud 需要带端口的本机 HTTP 源地址。')
  return url.origin
}

async function localApi(env) {
  const files = ['.env', '.env.development', '.env.local', '.env.development.local']
  const sources = await Promise.all(
    files.map(async (file) => {
      try {
        return await readFile(new URL('../apps/cloud/admin/' + file, import.meta.url), 'utf8')
      } catch (error) {
        if (error.code === 'ENOENT') return ''
        throw error
      }
    })
  )
  const values = developmentEnvironment(sources, env)
  const origin = localOrigin(values.ADMIN_WEB_ORIGIN || 'http://localhost:3000')
  if (
    new URL(origin).port === new URL(productionCloud).port ||
    new URL(origin).port === new URL(adminTunnelOrigin).port
  )
    throw new Error('测试 API 不能使用正式库 Cloud 或管理隧道端口，请选择跟随 Cloud 或远程 API。')
  return { origin, publicOrigin: localOrigin(values.ADMIN_WEB_PUBLIC_ORIGIN || origin) }
}

function adminOrigin(port) {
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535 || Number(port) === 80)
    throw new Error('SOLIPAW_DEV_ADMIN_PORT 需要有效的非默认 HTTP 端口。')
  return 'http://127.0.0.1:' + Number(port)
}

function remoteChoice(server, admin) {
  const url = URL.parse(server.url)
  const role = server.role === 'production' ? '正式' : '预发'
  const title = admin ? role + ' API · SSH' : '公网 Cloud · ' + role
  const name = title + ' · ' + server.label
  if (!url || url.protocol !== 'https:' || url.href !== url.origin + '/')
    return { name, disabled: '需要 HTTPS 源地址' }
  if (admin && !server.adminTunnel) return { name, disabled: '未配置 Admin SSH 隧道' }
  return {
    name: name + ' · ' + url.origin,
    value: { kind: 'remote', server, publicOrigin: url.origin },
  }
}

function cloudChoices(servers, configured) {
  const server = servers.find((server) => server.databaseTunnel)
  return [
    { name: '本机 Cloud · 测试库（自动初始化）', value: { kind: 'test' } },
    {
      name: '本机 Cloud · 正式库（SSH，真实读写）' + (server ? ' · ' + server.label : ''),
      value: { kind: 'database', server },
      disabled: !server
        ? '清单缺少 databaseTunnel'
        : !configured
          ? '请配置 ~/.config/solipaw/dev/production.env'
          : false,
    },
    ...servers.map((server) => remoteChoice(server, false)),
  ]
}

function adminChoices(servers, cloud) {
  const choices = []
  if (!cloud) choices.push({ name: '测试 API · 已启动的本机 Cloud', value: { kind: 'existing' } })
  else if (cloud.kind !== 'remote')
    choices.push({ name: '跟随本次本机 Cloud', value: { kind: 'follow' } })
  else {
    const selected = remoteChoice(cloud.server, true)
    choices.push({ ...selected, name: '跟随本次 Cloud · ' + selected.name })
  }
  for (const server of servers)
    if (cloud?.kind !== 'remote' || server !== cloud.server)
      choices.push(remoteChoice(server, true))
  return choices
}

export async function choose(
  servers,
  { prompts = { checkbox, select, confirm }, configured, env = process.env } = {}
) {
  const apps = await prompts.checkbox({
    message: '选择启动项目',
    choices: projects,
    validate: (choices) => choices.length > 0 || '请至少选择一个项目',
    theme: { style: { keysHelpTip: () => '↑↓ 移动，空格切换，a 全选，回车确认' } },
  })
  if (apps.length === 1 && apps[0] === 'electron') return { apps, cloud: null, api: null }
  if (!servers) {
    const inventory = await import('./deploy/servers.mjs')
    inventory.assertInventory()
    servers = inventory.servers
  }
  const selectTarget = (message, choices) => {
    if (choices.every((choice) => choice.disabled))
      throw new Error(message + '没有可用选项，请检查部署清单。')
    return prompts.select({
      message,
      choices,
      loop: false,
      theme: { style: { keysHelpTip: () => '↑↓ 选择，回车确认' } },
    })
  }
  const cloud = apps.includes('cloud')
    ? await selectTarget(
        '选择 Cloud 目标',
        cloudChoices(servers, configured ?? existsSync(configFile('devDatabase')))
      )
    : null
  let api = null
  if (apps.includes('admin')) {
    const target = await selectTarget('选择 Admin 的 Cloud API', adminChoices(servers, cloud))
    const real =
      target.server?.role === 'production' ||
      (target.kind === 'follow' && cloud.kind === 'database')
    api = {
      ...target,
      ...(target.kind === 'existing' ? await localApi(env) : {}),
      address: adminOrigin(env.SOLIPAW_DEV_ADMIN_PORT || (real ? '3101' : '3001')),
    }
  }
  const real = []
  if (cloud?.kind === 'database') real.push('本机 Cloud → ' + cloud.server.label + '正式库（SSH）')
  if (cloud?.kind === 'remote' && cloud.server.role === 'production')
    real.push('公网 Cloud → ' + cloud.publicOrigin)
  if (api?.server?.role === 'production')
    real.push('Admin → ' + api.server.label + '正式 API（SSH）')
  if (
    real.length &&
    !(await prompts.confirm({
      message: real.join('，') + '。操作可能读写真实数据，确认继续？',
      default: false,
    }))
  )
    return null
  return { apps, cloud, api }
}

export function cloudConfig(cloud, values) {
  if (cloud.kind === 'remote') {
    const url = new URL(cloud.publicOrigin)
    return {
      origin: url.origin,
      ...developmentDesktopDirectory(url, undefined, 'remote:' + cloud.server.name + ':'),
    }
  }
  if (cloud.kind !== 'database') throw new Error('无效的 Cloud 目标。')
  validateDevDatabase(values)
  const url = new URL('postgresql://127.0.0.1:' + databaseTunnelPort)
  url.username = encodeURIComponent(values.DATABASE_USER)
  url.password = encodeURIComponent(values.DATABASE_PASSWORD)
  url.pathname = '/' + values.DATABASE_NAME
  return {
    databaseURL: url.href,
    secret: values.PAYLOAD_SECRET,
    origin: productionCloud,
    ...developmentDesktopDirectory(url, undefined, 'database:' + cloud.server.name + ':'),
  }
}
