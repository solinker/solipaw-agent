import { readFileSync } from 'node:fs'

/**
 * 服务器清单：`pnpm run deploy` 的每个子命令都从这里取目标（deploy/cloud/README.md“服务器清单”）。
 *
 * - name      命令里用的名字（`--host demo`、`status demo`）。
 * - host      SSH 目标 user@host；也可以是 ~/.ssh/config 里的别名（user@别名）。
 * - role      production 生产、staging 预发。部署多台时先预发、后生产，前一台失败就停。
 * - domain    站点域名。NEXT_PUBLIC_SERVER_URL 在构建时写进产物，同一提交按域名各构建一次；部署前核对服务器
 *             runtime.env 的站点地址与它一致。
 * - primary   桌面客户端连的那台：灰度设置、浏览器扩展发布只写它的数据库。恰好一台。
 * - platform  运行时镜像架构，默认 linux/amd64。
 * - url       站点地址，默认 https://<domain>；只有 HTTP 的服务器（如本机沙箱）写 http://。
 * - connect   部署后从本机核对站点时连的地址 host:port，默认 SSH 主机的 443/80。
 * - databaseTunnel 唯一的正式库入口，独立于 Cloud 节点和 primary。仅用于本机开发的 SSH 转发。
 * - adminTunnel 本机 Admin 使用的受限 SSH 账号 user 和服务器回环 Cloud 端口 port。
 *
 * SOLIPAW_DEPLOY_SERVERS 可指定另一份本机 JSON 清单。仓库不提供远程目标。
 */
export const roles = ['staging', 'production']

function load() {
  const override = process.env.SOLIPAW_DEPLOY_SERVERS
  const file = override || new URL('../../.local-data/deploy/servers.json', import.meta.url)
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(parsed.servers) || !Array.isArray(parsed.retired ?? [])) throw new Error()
    return { servers: parsed.servers, retired: parsed.retired ?? [] }
  } catch (error) {
    if (!override && error.code === 'ENOENT') return { servers: [], retired: [] }
    throw new Error('无法读取服务器清单，请检查文件路径、权限和 JSON 格式。')
  }
}

/** 补上默认值：url、platform、label。 */
export function normalize(server) {
  return {
    label: server.name,
    platform: 'linux/amd64',
    primary: false,
    ...server,
    url: (server.url ?? `https://${server.domain}`).replace(/\/$/, ''),
  }
}

const loaded = load()
export const servers = loaded.servers.map(normalize)
export const retiredServers = loaded.retired.map((server) => ({ label: server.name, ...server }))

/** 清单本身的问题；空数组表示可用。发布命令启动时校验当前清单。 */
export function inventoryProblems(list = servers, retired = retiredServers) {
  const problems = []
  const names = new Set(), hosts = new Set()
  for (const server of [...list, ...retired]) {
    if (!/^[a-z][a-z0-9-]*$/.test(server.name ?? '')) problems.push(`服务器名 ${server.name} 只能用小写字母、数字和连字符`)
    if (names.has(server.name)) problems.push(`服务器名 ${server.name} 重复`)
    names.add(server.name)
    if (!/^[^\s@]+@[^\s@]+$/.test(server.host ?? '')) problems.push(`${server.name} 的 host 要写成 user@host`)
    if (hosts.has(server.host)) problems.push(`${server.host} 在清单里出现了两次`)
    hosts.add(server.host)
  }
  if (names.has('all')) problems.push('all 是保留字，不能当服务器名')
  for (const role of roles) if (names.has(role)) problems.push(`${role} 是角色名，不能当服务器名`)
  for (const server of list) {
    if (!roles.includes(server.role)) problems.push(`${server.name} 的 role 只能是 ${roles.join('、')}`)
    if (!/^[a-z0-9.-]+$/.test(server.domain ?? '')) problems.push(`${server.name} 的 domain 不是域名：${server.domain}`)
    if (!/^https?:\/\/[^/]+$/.test(server.url)) problems.push(`${server.name} 的 url 只能是 http(s)://主机：${server.url}`)
    else if (new URL(server.url).hostname !== server.domain) problems.push(`${server.name} 的 url 与 domain 不一致`)
    if (!['linux/amd64', 'linux/arm64'].includes(server.platform)) problems.push(`${server.name} 的 platform 只能是 linux/amd64 或 linux/arm64`)
    for (const key of ['adminTunnel', 'databaseTunnel']) {
      if (server[key] === undefined) continue
      const { user, port } = server[key] ?? {}
      if (!/^[a-z_][a-z0-9_-]*$/.test(user ?? '') || user === 'root' || server.host?.startsWith(user + '@'))
        problems.push(`${server.name} 的 ${key}.user 需要专用的非部署 SSH 账号`)
      if (!Number.isInteger(port) || port < 1 || port > 65535)
        problems.push(`${server.name} 的 ${key}.port 需要有效的回环端口`)
    }
    if (server.databaseTunnel) {
      if (server.role !== 'production') problems.push('databaseTunnel 只能配置在正式服务器')
      if (server.adminTunnel && (server.databaseTunnel.user === server.adminTunnel.user ||
        server.databaseTunnel.port === server.adminTunnel.port))
        problems.push('databaseTunnel 和 adminTunnel 必须使用不同的账号和端口')
    }
  }
  if (list.filter(server => server.databaseTunnel).length > 1)
    problems.push('正式库只允许一个 databaseTunnel 入口')
  const primaries = list.filter((server) => server.primary)
  if (list.length && primaries.length !== 1)
    problems.push(`要有且只有一台 primary（桌面客户端连的服务器），现在是 ${primaries.map((server) => server.name).join('、') || '没有'}`)
  if (primaries[0] && primaries[0].role !== 'production') problems.push('primary 必须是 production')
  return problems
}

export function assertInventory(list = servers, retired = retiredServers) {
  const problems = inventoryProblems(list, retired)
  if (problems.length) throw new Error(`服务器清单有问题：\n  ${problems.join('\n  ')}`)
}

export function primaryServer(list = servers) {
  return list.find((server) => server.primary)
}

/** 清单外的服务器（user@host）：要带 domain，角色记为 adhoc。 */
export function adhocServer(host, { domain, platform, url } = {}) {
  if (!/^[^\s@]+@[^\s@]+$/.test(host)) throw new Error(`服务器要写 user@host 或清单里的名字，收到 ${host}`)
  if (!domain) throw new Error(`${host} 不在清单里：加 --domain <域名>，或先把它加进本机服务器清单`)
  return normalize({ name: host, label: host, host, role: 'adhoc', domain, platform, url })
}

function retiredMatch(value, retired) {
  const address = value.slice(value.lastIndexOf('@') + 1)
  return retired.find((server) => server.name === value || server.host === value ||
    server.host.slice(server.host.lastIndexOf('@') + 1) === address)
}

/**
 * `--host` 等处的目标：逗号分隔的服务器名、角色名（production、staging）、all，或 user@host。
 * 返回去重后的服务器，按部署顺序排：预发在前，同角色按清单顺序。已停用的服务器报错。
 */
export function resolveTargets(spec, { list = servers, retired = retiredServers, domain, platform, url } = {}) {
  const picked = []
  for (const item of String(spec ?? '').split(',').map((value) => value.trim()).filter(Boolean)) {
    const stopped = retiredMatch(item, retired)
    if (stopped) throw new Error(`${item} 是${stopped.label}，已停止部署；请检查本机服务器清单`)
    if (item === 'all') picked.push(...list)
    else if (roles.includes(item)) picked.push(...list.filter((server) => server.role === item))
    else {
      const byName = list.find((server) => server.name === item) ?? list.find((server) => server.host === item)
      if (byName) picked.push(byName)
      else if (item.includes('@')) picked.push(adhocServer(item, { domain, platform, url }))
      else throw new Error(`没有叫 ${item} 的服务器；可用：${[...list.map((server) => server.name), ...roles, 'all'].join('、')}`)
    }
  }
  if (!picked.length) throw new Error('没有匹配的部署目标，请检查本机服务器清单或 SOLIPAW_DEPLOY_SERVERS。')
  const unique = [...new Map(picked.map((server) => [server.host, server])).values()]
  const rank = (server) => server.role === 'staging' ? 0 : server.role === 'adhoc' ? 1 : 2
  return unique.sort((a, b) => rank(a) - rank(b) || list.indexOf(a) - list.indexOf(b))
}

/** 只要一台：名字、user@host。 */
export function resolveServer(spec, options = {}) {
  const targets = resolveTargets(spec, options)
  if (targets.length !== 1) throw new Error(`这里只能指定一台服务器，${spec} 对应 ${targets.length} 台`)
  return targets[0]
}

/** migrate-server 的来源与 backup copy 的去处可以是已停用的服务器。 */
export function resolveAnyServer(spec, { list = servers, retired = retiredServers, domain } = {}) {
  const stopped = retired.find((server) => server.name === spec || server.host === spec)
  if (stopped) return { ...stopped, role: 'retired', retired: true }
  const known = list.find((server) => server.name === spec || server.host === spec)
  if (known) return known
  if (/^[^\s@]+@[^\s@]+$/.test(spec)) return { name: spec, label: spec, host: spec, role: 'adhoc', domain }
  throw new Error(`没有叫 ${spec} 的服务器`)
}

export function describeServer(server) {
  return server.label && server.label !== server.name ? `${server.name}（${server.label}，${server.host}）` : server.host
}

/** 同一站点地址与架构只构建一次。返回 [{ url, platform, servers }]。 */
export function buildGroups(targets) {
  const groups = new Map()
  for (const server of targets) {
    const key = `${server.url} ${server.platform}`
    if (!groups.has(key)) groups.set(key, { url: server.url, platform: server.platform, servers: [] })
    groups.get(key).servers.push(server)
  }
  return [...groups.values()]
}
