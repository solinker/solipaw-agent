/**
 * The one way the Cloud database is migrated: development setup, CI, the release build and deploy.sh all run it
 * (`pnpm --filter @solipaw/cloud db:migrate` is `up`). DATABASE_URL selects the database.
 *   node --import tsx scripts/migrate.ts status [--running=<schema version>]
 *   node --import tsx scripts/migrate.ts up [--report] [--lock-timeout=10s]
 * `status` prints key=value lines on stdout for deploy.sh and a readable summary on stderr; `--running` asks whether
 * the release built for that schema version still runs after `up`. `up` runs every pending migration in one
 * transaction (src/services/migration-runner.ts); `--report` prints how many rows each table gained or lost.
 */
import pg from 'pg'
import { MigrationCleanupRequired } from '../src/services/database-schema'
import {
  loadMigrations,
  MigrationError,
  planMigrations,
  readState,
  runMigrations,
  type RowChange,
} from '../src/services/migration-runner'

const [command, ...rest] = process.argv.slice(2)
const options = new Map(
  rest.map((argument) => {
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(argument)
    if (!match) fail(`未知参数：${argument}`)
    return [match[1]!, match[2] ?? 'true'] as const
  })
)
const allowed = command === 'status' ? ['running'] : command === 'up' ? ['report', 'lock-timeout'] : undefined
if (!allowed) fail('用法：migrate.ts status [--running=<版本>] | up [--report] [--lock-timeout=10s]')
for (const key of options.keys()) if (!allowed.includes(key)) fail(`未知参数：--${key}`)
const connection = process.env.DATABASE_URL
if (!connection) fail('缺少 DATABASE_URL。')

try {
  const migrations = await loadMigrations()
  if (command === 'status') await status(connection, migrations, options.get('running'))
  else {
    const result = await runMigrations(connection, migrations, {
      report: options.has('report'),
      lockTimeout: options.get('lock-timeout'),
    })
    if (result.applied.length) console.error(`已执行 ${result.applied.length} 个迁移，提交为一个事务。`)
    if (options.has('report')) printChanges(result.changes)
  }
} catch (error) {
  if (error instanceof MigrationCleanupRequired)
    fail(`${error.message}。迁移已回滚，数据库保持原样。`, MigrationCleanupRequired.exitCode)
  if (error instanceof MigrationError) fail(error.message)
  console.error(error)
  fail('迁移失败，事务已回滚，数据库保持原样。')
}

async function status(connection: string, migrations: Awaited<ReturnType<typeof loadMigrations>>, running?: string) {
  const client = new pg.Client({ connectionString: connection })
  await client.connect()
  const state = await readState(client).finally(() => client.end())
  const plan = planMigrations(state, migrations)
  const current = migrations.at(-1)!.name
  const lines = {
    fresh: state.fresh ? 1 : 0,
    version: state.version ?? '',
    pending: plan.pending.map((migration) => migration.name).join(' '),
    incompatible: plan.incompatible.map((migration) => migration.name).join(' '),
    deletes: plan.deletes.map((migration) => migration.name).join(','),
    unknown: plan.unknown.join(' '),
    problem: plan.problem ?? '',
    admits: plan.problem ? 0 : plan.admits(current) ? 1 : 0,
    ...(running === undefined ? {} : { running_admits: !plan.problem && plan.admits(running) ? 1 : 0 }),
  }
  for (const [key, value] of Object.entries(lines)) console.log(`${key}=${value}`)

  console.error(
    state.fresh ? '数据库：空库。' : `数据库：版本 ${state.version ?? '（无）'}，已执行 ${state.applied.length} 个迁移。`
  )
  if (plan.pending.length) {
    console.error(`待执行 ${plan.pending.length} 个迁移：`)
    for (const migration of plan.pending) {
      const notes = [
        migration.effect.compatible ? '旧版本可继续运行' : '旧版本不能在迁移后运行',
        ...(!state.fresh && migration.effect.deletes ? [`删除：${migration.effect.deletes}`] : []),
      ]
      console.error(`  ${migration.name}  ${notes.join('；')}`)
    }
  } else console.error('没有待执行的迁移。')
  if (plan.unknown.length) console.error(`数据库已执行、这个发布没有的迁移：${plan.unknown.join('、')}`)
}

function printChanges(changes: RowChange[]) {
  if (!changes.length) return console.error('各表行数没有变化。')
  console.error('各表行数变化：')
  for (const { table, before, after } of changes) {
    const text =
      before === null ? `新表，${after} 行` : after === null ? `删除整张表，原有 ${before} 行` : `${before} → ${after}（${after - before > 0 ? '+' : ''}${after - before}）`
    console.error(`  ${table}  ${text}`)
  }
}

function fail(message: string, code = 1): never {
  console.error(message)
  process.exit(code)
}
