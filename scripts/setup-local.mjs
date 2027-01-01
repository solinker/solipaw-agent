import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseEnv } from 'node:util'
import { localDatabaseURL } from '../apps/cloud/scripts/lib/development-environment.ts'
import {
  admitsDatabase,
  assertCurrentDatabase,
  CURRENT_DATABASE_READINESS_QUERY,
  CURRENT_DATABASE_SCHEMA,
  DATABASE_ADMISSION_QUERY,
  DATABASE_SCHEMA_VERSIONS,
  MigrationCleanupRequired,
} from '../apps/cloud/src/services/database-schema.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const cloud = path.join(root, 'apps/cloud')
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]'])

export async function checkExistingDatabase(url) {
  await queryDatabase(url, assertCurrentDatabase, { query_timeout: 5000 })
}

async function queryDatabase(url, operation, options) {
  const { Client } = createRequire(path.join(cloud, 'package.json'))('pg')
  const client = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000, ...options })
  try {
    await client.connect()
    return await operation(client)
  } finally {
    await client.end()
  }
}

export async function databaseState(url) {
  return queryDatabase(url, async (client) => {
    const marker = await client.query('SELECT to_regclass($1) AS current_marker', ['public.solinker_schema'])
    if (marker.rows[0].current_marker) {
      const result = await client.query(CURRENT_DATABASE_READINESS_QUERY)
      const version = result.rows[0]?.version
      if (result.rows.length !== 1) return 'outdated'
      if (version === CURRENT_DATABASE_SCHEMA) return 'current'
      // Written by an earlier migration of this history: pending migrations upgrade it in place.
      if (DATABASE_SCHEMA_VERSIONS.includes(version)) return 'behind'
      // Migrated by a newer checkout: usable as it is when the migrations after this one kept older code working.
      const admission = await client.query(DATABASE_ADMISSION_QUERY, [CURRENT_DATABASE_SCHEMA]).catch((error) => {
        // 42703: a schema from before `compatible_from`, which admits its own version only.
        if (error.code === '42703') return { rows: [] }
        throw error
      })
      return admitsDatabase(admission.rows[0]) ? 'current' : 'outdated'
    }
    const result = await client.query("SELECT 1 FROM pg_tables WHERE schemaname = 'public' LIMIT 1")
    return result.rows.length ? 'outdated' : 'empty'
  }).catch((error) => {
    if (error.code === '3D000') return 'missing'
    if (error.code === '42P01') return 'outdated'
    throw error
  })
}

export async function prepareDatabase(connection, migrate, { rebuild = false } = {}) {
  const selected = localDatabaseURL(connection)
  const admin = new URL(selected)
  admin.pathname = '/postgres'
  return queryDatabase(admin, async (client) => {
    // Cloud and Electron can start together. PostgreSQL owns initialization order;
    // closing this connection also releases the lock after a failed process.
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [
      `solinker_setup_${CURRENT_DATABASE_SCHEMA}`,
    ])
    const state = await databaseState(selected)
    if (!rebuild || state !== 'outdated') {
      try {
        return await initializeDatabase(selected, state, migrate, client)
      } catch (error) {
        if (!rebuild || state !== 'behind' || !(error instanceof MigrationCleanupRequired)) throw error
      }
    }
    const target = rebuiltDatabaseURL(selected)
    if (target.pathname === selected.pathname)
      throw new Error('当前版本的测试库也不兼容，已停止初始化，保留原库和配置。')
    console.log(`测试库 ${selected.pathname.slice(1)} 的结构或数据不兼容，保留原库，改用 ${target.pathname.slice(1)}。`)
    return initializeDatabase(target, await databaseState(target), migrate, client)
  })
}

export async function ensureLocalDatabase(connection, start) {
  const selected = localDatabaseURL(connection)
  // The selected database may not exist yet; check the server through its admin database.
  selected.pathname = '/postgres'
  try {
    await queryDatabase(selected, (client) => client.query('SELECT 1'))
  } catch (error) {
    if (error.code !== 'ECONNREFUSED') throw error
    await start()
  }
}

async function initializeDatabase(selected, state, migrate, client) {
  if (!['current', 'behind', 'empty', 'missing'].includes(state))
    throw new Error('非当前数据库结构，已拒绝自动初始化或转换；现有数据和连接保持不变。')
  if (state === 'missing') {
    const name = decodeURIComponent(selected.pathname.slice(1))
    if (!/^[a-zA-Z0-9_]{1,63}$/.test(name))
      throw new Error('开发数据库名只允许字母、数字、下划线，最长 63 字符。')
    await client.query(`CREATE DATABASE "${name}"`)
  }
  if (state !== 'current') await migrate(selected.href)
  if ((await databaseState(selected)) !== 'current')
    throw new Error('数据库初始化没有完成，尚未切换配置。')
  return selected
}

/** An outdated development database is left intact; setup moves to the one named after the current schema. */
export function rebuiltDatabaseURL(selected) {
  const target = new URL(selected)
  const schema = CURRENT_DATABASE_SCHEMA.toLowerCase().replace(/[^a-z0-9_]/g, '_')
  target.pathname = `/${`solinker_dev_${schema}`.slice(0, 63)}`
  return target
}

/** Each current database has one current-contract desktop data scope. */
export function developmentDesktopDirectory(selected, previous, scope = '') {
  const identity = `${scope}${selected.host}${selected.pathname}`
  const databaseIdentity = createHash('sha256').update(identity).digest('hex').slice(0, 16)
  const base = path.join(root, '.local-data/desktop')
  const configured = previous?.version === 1 && previous.databaseIdentity === databaseIdentity &&
    typeof previous.desktopDirectory === 'string' && path.dirname(path.resolve(previous.desktopDirectory)) === base
  return { databaseIdentity, desktopDirectory: configured ? path.resolve(previous.desktopDirectory) : path.join(base, databaseIdentity) }
}

async function readOptional(filename) {
  try {
    return await readFile(filename, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
}

export function updateEnvironment(source, values) {
  let result = source
  const current = parseEnv(source)
  for (const [key, value] of Object.entries(values)) {
    if (current[key] === value) continue
    if (!/^[A-Z][A-Z0-9_]*$/.test(key) || /[\r\n"]/.test(value))
      throw new Error('环境配置必须是单行值。')
    const line = `${key}="${value}"`
    const expression = new RegExp(`^(?:export\\s+)?${key}\\s*=.*$`, 'gm')
    result = expression.test(result)
      ? result.replace(expression, () => line)
      : `${result}${result && !result.endsWith('\n') ? '\n' : ''}${line}\n`
  }
  return result
}

/** Sources run from lowest to highest priority, matching Next development mode. */
export function developmentEnvironment(sources, environment = process.env) {
  return Object.assign({}, ...sources.map((source) => parseEnv(source)), environment)
}

async function saveEnvironment(filename, source, values, backupDirectory) {
  const next = updateEnvironment(source, values)
  if (next === source) return
  if (source) {
    await mkdir(backupDirectory, { recursive: true, mode: 0o700 })
    await writeFile(
      path.join(backupDirectory, path.relative(root, filename).replaceAll(path.sep, '_')),
      source,
      { mode: 0o600, flag: 'wx' }
    )
  }
  const temporary = `${filename}.${randomUUID()}.tmp`
  await writeFile(temporary, next, { mode: 0o600, flag: 'wx' })
  await rename(temporary, filename)
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    // Windows package managers are .cmd shims; cmd.exe resolves them, while a direct spawn cannot.
    const child = process.platform === 'win32' && command !== process.execPath
      ? spawn([command, ...args].map((argument) => `"${argument.replaceAll('"', '""')}"`).join(' '),
        { cwd: root, stdio: 'inherit', shell: true, ...options })
      : spawn(command, args, { cwd: root, stdio: 'inherit', ...options })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) return resolve()
      const error = new Error(`${command} 执行失败（${signal || code}）`)
      error.exitCode = code
      reject(error)
    })
  })
}

export async function migrateLocalDatabase(database, env) {
  const selected = localDatabaseURL(database, env.PGPORT)
  // pnpm --filter collapses all non-zero exit codes to 1, losing the explicit data rejection.
  try {
    await run(process.execPath, ['--import', './scripts/load-env.mjs', '--import', 'tsx', 'scripts/migrate.ts', 'up'], {
      cwd: cloud,
      env: { ...env, DATABASE_URL: selected.href, NODE_ENV: 'production' },
    })
  } catch (error) {
    if (error.exitCode !== MigrationCleanupRequired.exitCode) throw error
    throw new MigrationCleanupRequired('已有数据需要单独清理，不能原地升级。', { cause: error })
  }
}

export async function setupLocal({ beforeSetup, dependenciesBuilt = false } = {}) {
  const rootFile = path.join(root, '.env')
  const cloudFiles = ['.env', '.env.development', '.env.local', '.env.development.local']
    .map((filename) => path.join(cloud, filename))
  const [rootSource, ...cloudSources] = await Promise.all([readOptional(rootFile), ...cloudFiles.map(readOptional)])
  const cloudFile = cloudFiles.at(-1)
  const cloudSource = cloudSources.at(-1)
  const rootEnv = parseEnv(rootSource)
  const cloudEnv = developmentEnvironment(cloudSources)
  if (cloudEnv.SOLIPAW_DEV_EXISTING_DATABASE === '1') throw new Error('已有数据库禁止执行开发初始化')
  const password = rootEnv.POSTGRES_PASSWORD || randomBytes(24).toString('hex')
  const port = rootEnv.POSTGRES_PORT || '55432'
  const connection = localDatabaseURL(
    cloudEnv.DATABASE_URL ||
      `postgresql://solipaw:${encodeURIComponent(password)}@127.0.0.1:${port}/solipaw`,
    cloudEnv.PGPORT
  )
  const origin = new URL(cloudEnv.NEXT_PUBLIC_SERVER_URL || 'http://localhost:3000')
  if (!localHosts.has(origin.hostname) || !['http:', 'https:'].includes(origin.protocol))
    throw new Error('本地初始化需要本机 Cloud 地址；远程配置保持不变。')
  await beforeSetup?.(connection, origin)
  const secret = cloudEnv.PAYLOAD_SECRET || randomBytes(48).toString('hex')
  const backup = path.join(root, '.local-data/config-backups', `${Date.now()}-${randomUUID()}`)
  await saveEnvironment(
    rootFile,
    rootSource,
    { POSTGRES_PASSWORD: password, POSTGRES_PORT: port },
    backup
  )
  await ensureLocalDatabase(connection.href, () => run('docker', ['compose', 'up', '-d', '--wait', 'postgres']))
  const selected = await prepareDatabase(connection.href, async (database) => {
    if (!dependenciesBuilt) {
      await run('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=@solipaw/cloud^...'])
      dependenciesBuilt = true
    }
    await migrateLocalDatabase(database, { ...cloudEnv, PAYLOAD_SECRET: secret })
  }, { rebuild: true })
  // Only switch the application after initialization and schema verification both succeed.
  await saveEnvironment(
    cloudFile,
    cloudSource,
    {
      DATABASE_URL: selected.href,
      PAYLOAD_SECRET: secret,
      NEXT_PUBLIC_SERVER_URL: origin.origin,
      NEXT_TELEMETRY_DISABLED: cloudEnv.NEXT_TELEMETRY_DISABLED || '1',
    },
    backup
  )
  const manifestPath = path.join(root, '.local-data/development.json')
  const rawManifest = await readOptional(manifestPath)
  const previousManifest = rawManifest ? JSON.parse(rawManifest) : undefined
  const { databaseIdentity, desktopDirectory } = developmentDesktopDirectory(selected, previousManifest)
  await mkdir(desktopDirectory, { recursive: true, mode: 0o700 })
  let seeded = previousManifest?.seeded === databaseIdentity
  if (!seeded) {
    const seedEnv = { ...process.env, ...cloudEnv, DATABASE_URL: selected.href, PAYLOAD_SECRET: secret, NODE_ENV: 'development' }
    seeded = await run('pnpm', ['--filter', '@solipaw/cloud', 'dev:seed-user'], { env: seedEnv })
      .then(() => true)
      .catch(() => {
        console.warn('开发用户创建失败，下次启动会重试。')
        return false
      })
  }

  const manifest = {
    version: 1,
    schema: CURRENT_DATABASE_SCHEMA,
    databaseIdentity,
    dashboardURL: new URL('/dashboard', origin).href,
    desktopDirectory,
    ...(seeded ? { seeded: databaseIdentity } : {}),
  }
  const temporary = `${manifestPath}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  await rename(temporary, manifestPath)
  console.log(
    `本地环境已就绪：数据库 ${selected.pathname.slice(1)}；桌面目录 ${path.relative(root, desktopDirectory)}。当前业务结构检查通过。`
  )
  return { origin: origin.origin, databaseIdentity, desktopDirectory, databaseURL: selected.href, secret }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await setupLocal()
}
