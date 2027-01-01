import type { MigrateUpArgs } from '@payloadcms/db-postgres'
import { drizzle } from '@payloadcms/db-postgres/drizzle/node-postgres'
import pg from 'pg'
import { admitsDatabase, DATABASE_SCHEMA_VERSIONS, type MigrationEffect } from './database-schema'

/**
 * Runs this release's pending migrations in one transaction (scripts/migrate.ts is the command line): a failure
 * anywhere leaves the database exactly as it was, so the running release can keep serving or start again. Payload's
 * own `migrate` commits each migration separately and would leave a database half way between two releases.
 * Migrations get the transaction and an empty-schema flag. No Payload instance or request is available.
 */

export const BASELINE_MIGRATION = '20261028_100000_baseline'

export type Migration = {
  name: string
  up(args: MigrateUpArgs & { emptyBootstrap?: boolean }): Promise<void>
  effect: MigrationEffect
}

type Queryable = { query: pg.Client['query'] }

export class MigrationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MigrationError'
  }
}

/** The release's migrations in the order Payload registered them (`migrations/index.ts`), with their effects. */
export async function loadMigrations(): Promise<Migration[]> {
  const { migrations } = await import('../migrations/index')
  const directory = new URL('../migrations/', import.meta.url)
  const loaded = await Promise.all(
    migrations.map(async (migration): Promise<Migration> => {
      // The baseline is frozen; it initializes an empty database only.
      if (migration.name === BASELINE_MIGRATION) return { ...migration, effect: { compatible: false } }
      const module = (await import(new URL(`${migration.name}.ts`, directory).href)) as { effect?: MigrationEffect }
      if (typeof module.effect?.compatible !== 'boolean')
        throw new MigrationError(`迁移 ${migration.name} 没有导出 effect（见 deploy/cloud/README.md“数据库变更”）。`)
      return { ...migration, effect: module.effect }
    })
  )
  return checkOrder(loaded)
}

/** Names start with their timestamp; the schema checks compare them, so the list must be in name order. */
export function checkOrder<T extends { name: string }>(migrations: T[]): T[] {
  for (let i = 1; i < migrations.length; i++)
    if (migrations[i - 1]!.name >= migrations[i]!.name)
      throw new MigrationError(`migrations/index.ts 没有按名字排序：${migrations[i - 1]!.name} 排在 ${migrations[i]!.name} 前面。`)
  return migrations
}

export type MigrationState = {
  /** No `payload_migrations` yet: the baseline initializes it. */
  fresh: boolean
  version: string | null
  compatibleFrom: string | null
  /** Names in `payload_migrations`, sorted. */
  applied: string[]
  /** Rows Payload writes in development push mode (batch -1). */
  pushed: boolean
}

export async function readState(client: Queryable): Promise<MigrationState> {
  const tables = (
    await client.query<{ migrations: string | null; schema: string | null }>(
      "SELECT to_regclass('public.payload_migrations') AS migrations, to_regclass('public.solinker_schema') AS schema"
    )
  ).rows[0]!
  const rows = tables.migrations
    ? (await client.query<{ name: string; batch: string }>('SELECT name, batch FROM public.payload_migrations')).rows
    : []
  let version: string | null = null
  let compatibleFrom: string | null = null
  if (tables.schema) {
    const marker = (await hasCompatibility(client)) ? 'version, compatible_from' : 'version, NULL AS compatible_from'
    const row = (
      await client.query<{ version: string; compatible_from: string | null }>(
        `SELECT ${marker} FROM public.solinker_schema WHERE id = 1`
      )
    ).rows[0]
    version = row?.version ?? null
    compatibleFrom = row?.compatible_from ?? null
  }
  return {
    fresh: !tables.migrations,
    version,
    compatibleFrom,
    applied: rows.filter((row) => Number(row.batch) !== -1).map((row) => row.name).sort(),
    pushed: rows.some((row) => Number(row.batch) === -1),
  }
}

async function hasCompatibility(client: Queryable): Promise<boolean> {
  const result = await client.query(
    "SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'solinker_schema' AND column_name = 'compatible_from'"
  )
  return result.rows.length > 0
}

export type MigrationPlan = {
  pending: Migration[]
  /** Applied migrations this release does not ship (the database belongs to a newer release). */
  unknown: string[]
  /** Pending migrations named before the newest applied one. */
  outOfOrder: string[]
  /** Pending migrations older code cannot run after. */
  incompatible: Migration[]
  /** Pending migrations that delete or rewrite user data; none on a fresh database, which has no data. */
  deletes: Migration[]
  /** Why `up` must refuse, if it must. */
  problem?: string
  /** Whether code built for `version` runs on the database once the pending migrations have run. */
  admits(version: string): boolean
}

export function planMigrations(state: MigrationState, migrations: Migration[]): MigrationPlan {
  const known = new Set(migrations.map((migration) => migration.name))
  const done = new Set(state.applied)
  const pending = migrations.filter((migration) => !done.has(migration.name))
  const unknown = state.applied.filter((name) => !known.has(name))
  const latest = state.applied.at(-1)
  const outOfOrder = latest ? pending.filter((migration) => migration.name < latest).map((migration) => migration.name) : []
  let problem: string | undefined
  if (state.pushed) problem = '数据库里有开发模式（push）直接写入的结构，不能按迁移升级。'
  else if (pending.length && unknown.length)
    problem = `数据库已执行这个发布没有的迁移（${unknown.join('、')}），又缺少这个发布的迁移（${pending.map((migration) => migration.name).join('、')}）：两边的迁移历史分叉了。`
  else if (outOfOrder.length)
    problem = `迁移 ${outOfOrder.join('、')} 排在数据库里最新的 ${latest} 之前：请把它改名到 ${latest} 之后再发布，新迁移只能排在已执行的之后。`
  const applied = new Set([...state.applied, ...pending.map((migration) => migration.name)])
  const after = pending.length
    ? { version: migrations.at(-1)!.name, compatible_from: compatibleFrom(migrations) }
    : state.version === null
      ? undefined
      : { version: state.version, compatible_from: state.compatibleFrom }
  return {
    pending,
    unknown,
    outOfOrder,
    incompatible: pending.filter((migration) => !migration.effect.compatible),
    deletes: state.fresh ? [] : pending.filter((migration) => migration.effect.deletes),
    problem,
    admits: (version) => !!after && admitsDatabase({ ...after, applied: applied.has(version) }, version),
  }
}

/** The oldest code version that runs after all of `migrations`: code at or after their last incompatible one. */
export function compatibleFrom(migrations: Migration[]): string {
  const incompatible = migrations.filter((migration) => !migration.effect.compatible)
  return incompatible.at(-1)!.name
}

/** The version a migration writes to `solinker_schema` (the frozen baseline writes its own marker). */
function writtenVersion(name: string): string {
  return name === BASELINE_MIGRATION ? DATABASE_SCHEMA_VERSIONS[0]! : name
}

export type RowChange = { table: string; before: number | null; after: number | null }

export type RunOptions = {
  /** Count the rows of every table before and after (deploy.sh's rehearsal on a copy of production). */
  report?: boolean
  /** Give up instead of queueing behind running queries (`SET LOCAL lock_timeout`), when the old release serves. */
  lockTimeout?: string
  log?: (line: string) => void
}

export async function runMigrations(connectionString: string, migrations: Migration[], options: RunOptions = {}) {
  const log = options.log ?? ((line: string) => console.error(line))
  if (options.lockTimeout !== undefined && !/^\d+(ms|s|min)$/.test(options.lockTimeout))
    throw new MigrationError(`锁等待时间格式不对：${options.lockTimeout}（例如 10s）。`)
  checkOrder(migrations)
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    await client.query('BEGIN')
    if (options.lockTimeout) await client.query(`SET LOCAL lock_timeout = '${options.lockTimeout}'`)
    // One run at a time; the lock is released with the transaction.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('solinker_migrate'))")
    const state = await readState(client)
    const plan = planMigrations(state, migrations)
    if (plan.problem) throw new MigrationError(plan.problem)
    if (!plan.pending.length) {
      await client.query('ROLLBACK')
      log('没有待执行的迁移。')
      return { applied: [] as string[], changes: [] as RowChange[] }
    }
    const before = options.report && !state.fresh ? await countRows(client) : new Map<string, number>()
    const batch = state.fresh
      ? 1
      : Number(
          (await client.query<{ batch: string }>('SELECT coalesce(max(batch), 0) AS batch FROM public.payload_migrations WHERE batch <> -1'))
            .rows[0]!.batch
        ) + 1
    // Only a completely empty schema initialized in this transaction can discard baseline-only objects.
    const emptyBootstrap =
      state.fresh &&
      state.version === null &&
      plan.pending[0]?.name === BASELINE_MIGRATION &&
      (await client.query("SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace LIMIT 1")).rowCount === 0
    const db = drizzle(client)
    for (const migration of plan.pending) {
      const started = Date.now()
      log(`迁移 ${migration.name} …`)
      await migration.up({ db, emptyBootstrap } as unknown as MigrateUpArgs)
      await client.query('INSERT INTO public.payload_migrations (name, batch) VALUES ($1, $2)', [migration.name, batch])
      log(`  完成，${Date.now() - started} ms`)
    }
    const last = migrations.at(-1)!.name
    const version = (await client.query<{ version: string }>('SELECT version FROM public.solinker_schema WHERE id = 1')).rows[0]?.version
    if (version !== writtenVersion(last))
      throw new MigrationError(`迁移完成后 solinker_schema 的版本是 ${version ?? '（空）'}，应为 ${writtenVersion(last)}：每个迁移要在 up 的最后写入自己的版本。`)
    // Schemas before 20261117_220000_add_schema_compatibility have no column; they admit their own version only.
    if (await hasCompatibility(client))
      await client.query('UPDATE public.solinker_schema SET compatible_from = $1 WHERE id = 1', [compatibleFrom(migrations)])
    const changes = options.report ? diffRows(before, await countRows(client)) : []
    await client.query('COMMIT')
    return { applied: plan.pending.map((migration) => migration.name), changes }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    await client.end()
  }
}

async function countRows(client: Queryable): Promise<Map<string, number>> {
  const tables = await client.query<{ name: string }>(
    "SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1"
  )
  const counts = new Map<string, number>()
  for (const { name } of tables.rows) {
    const result = await client.query<{ n: string }>(`SELECT count(*) AS n FROM public."${name.replaceAll('"', '""')}"`)
    counts.set(name, Number(result.rows[0]!.n))
  }
  return counts
}

function diffRows(before: Map<string, number>, after: Map<string, number>): RowChange[] {
  const changes: RowChange[] = []
  for (const table of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const was = before.get(table) ?? null
    const now = after.get(table) ?? null
    // A new empty table says nothing about data; dropped tables and changed counts do.
    if (was !== now && !(was === null && now === 0)) changes.push({ table, before: was, after: now })
  }
  return changes
}

