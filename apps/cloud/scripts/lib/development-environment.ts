const local = new Set(['localhost', '127.0.0.1', '[::1]'])

// Keep every initialization entry point away from the production SSH forward.
export const databaseTunnelPort = 15432

export function localDatabaseURL(value: string, pgPort = process.env.PGPORT): URL {
  const database = URL.parse(value)
  if (!database || !local.has(database.hostname) || database.pathname.length < 2 || database.hash)
    throw new Error('测试库只允许包含库名的本机 PostgreSQL 地址。')
  if (!['postgres:', 'postgresql:'].includes(database.protocol) ||
    [...database.searchParams.keys()].some((key) => /^(host|hostaddr|port|database|dbname|user|password|connectionString)$/i.test(key)))
    throw new Error('开发初始化需要 PostgreSQL 地址，且不允许查询参数覆盖连接目标')
  if (!database.port && pgPort) {
    if (!/^\d+$/.test(pgPort) || Number(pgPort) < 1 || Number(pgPort) > 65535)
      throw new Error('PGPORT 需要有效的 PostgreSQL 端口')
    database.port = pgPort
  }
  if (Number(database.port) === databaseTunnelPort)
    throw new Error('测试库禁止使用正式库 SSH 隧道端口。')
  return database
}

/** This operator only targets development environments; errors never include connection credentials. */
export function assertDevelopmentEnvironment(env: Record<string, string | undefined>): void {
  if (env.NODE_ENV !== 'development') throw new Error('开发初始化仅允许在 development 环境执行')
  if (env.SOLIPAW_DEV_EXISTING_DATABASE === '1') throw new Error('已有数据库禁止执行开发初始化')
  localDatabaseURL(env.DATABASE_URL ?? '', env.PGPORT)
  if (env.NEXT_PUBLIC_SERVER_URL) {
    let server: URL
    try { server = new URL(env.NEXT_PUBLIC_SERVER_URL) }
    catch { throw new Error('开发站点必须使用本机 HTTP 或 HTTPS 地址') }
    if (!local.has(server.hostname) || !['http:', 'https:'].includes(server.protocol))
      throw new Error('开发站点必须使用本机 HTTP 或 HTTPS 地址')
  }
  if (!env.PAYLOAD_SECRET) throw new Error('请保留并配置当前开发环境的 PAYLOAD_SECRET')
}
