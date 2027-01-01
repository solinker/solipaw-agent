import { randomUUID } from 'node:crypto'
import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 新列可为空；任务改指向自己的副本后，旧版本照样按 script_id 读和运行，副本对它只是普通脚本。
export const effect: MigrationEffect = { compatible: true }

type Db = MigrateUpArgs['db']
type TaskRow = { id: string; owner_id: number; script_id: string; version_policy: { type: string; version?: number } }
type ScriptRow = { id: string; name: string; description: string | null }
type VersionRow = { version: string; source: string; ir: unknown; market_version_id: string | null }

const rowsOf = async <T>(db: Db, query: ReturnType<typeof sql>) => (await db.execute(query)).rows as T[]

/** `call` 步骤的目标（任意深度）。 */
function calledIds(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) calledIds(item, into)
  else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (record.kind === 'call' && typeof record.scriptId === 'string') into.add(record.scriptId)
    for (const item of Object.values(record)) calledIds(item, into)
  }
  return into
}

function retargeted(value: unknown, copies: Map<string, string>): unknown {
  if (Array.isArray(value)) return value.map((item) => retargeted(item, copies))
  if (!value || typeof value !== 'object') return value
  const record = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, retargeted(item, copies)]))
  if (record.kind === 'call' && typeof record.scriptId === 'string') record.scriptId = copies.get(record.scriptId) ?? record.scriptId
  return record
}

/** 任务正在跑的版本：固定的那个（不在了就用最新），否则最新。 */
async function versionOf(db: Db, scriptId: string, pinned: number | undefined) {
  const at = (version: number | null) => rowsOf<VersionRow>(db, sql`
    SELECT v.version, v.source, v.ir, v.market_version_id FROM scripts s
    JOIN script_versions v ON v.script_id=s.id AND v.version=COALESCE(${version}::numeric, s.latest_version)
    WHERE s.id=${scriptId}`)
  return (pinned ? (await at(pinned))[0] : undefined) ?? (await at(null))[0]
}

/** 给任务复制它的脚本和（任意深度）调用的脚本，任务改指向副本；找不到的被调用脚本保持原样。 */
async function copyFor(db: Db, task: TaskRow) {
  const copies = new Map<string, string>()
  const originals: { script: ScriptRow; version: VersionRow }[] = []
  for (const queue = [task.script_id]; queue.length;) {
    const id = queue.shift()!
    if (copies.has(id)) continue
    const [script] = await rowsOf<ScriptRow>(db, sql`SELECT id, name, description FROM scripts WHERE id=${id} AND owner_id=${task.owner_id}`)
    const root = id === task.script_id
    const version = script ? await versionOf(db, id, root && task.version_policy.type === 'pinned' ? task.version_policy.version : undefined) : undefined
    if (!script || !version) {
      if (root) return
      copies.set(id, id)
      continue
    }
    copies.set(id, randomUUID())
    originals.push({ script, version })
    if (version.ir) queue.push(...calledIds(version.ir))
  }
  for (const { script, version } of originals) {
    const id = copies.get(script.id)!
    const note = `复制自「${script.name}」的版本 ${Number(version.version)}`.slice(0, 2000)
    const ir = version.ir ? JSON.stringify(retargeted(version.ir, copies)) : null
    await db.execute(sql`
      INSERT INTO scripts (id, owner_id, name, description, task_id, latest_version)
      VALUES (${id}, ${task.owner_id}, ${script.name}, ${script.description ?? ''}, ${task.id}, 1)`)
    await db.execute(sql`
      INSERT INTO script_versions (id, owner_id, script_id, version, base_version, source, note, ir, market_version_id)
      VALUES (${randomUUID()}, ${task.owner_id}, ${id}, 1, NULL, ${version.source}, ${note}, ${ir}::jsonb, ${version.market_version_id})`)
  }
  await db.execute(sql`
    UPDATE tasks SET script_id=${copies.get(task.script_id)!}, version_policy='{"type":"latest"}'::jsonb,
      source_script_id=${task.script_id}, source_version=${Number(originals[0]!.version.version)}
    WHERE id=${task.id}`)
}

/**
 * 任务的脚本改成建任务时复制的一份（docs/task-script-copy.md）：`scripts.task_id` 是副本所属的任务（随任务删除），
 * `tasks.source_script_id` / `source_version` 记复制自哪个脚本的哪个版本（原脚本删了置空）。已有的每个任务按它正在跑的
 * 版本（固定的那个或最新）复制一份，连同调用的脚本，任务改指向副本、版本策略改为最新；原脚本不动，对话里
 * 后来的修改不再进任务，删除对话也不再因为任务被拦。对话工作稿里调用别的对话脚本的步骤不改。
 * `down` 把任务指回原脚本（原脚本已删的任务留在副本上），再删掉其余副本和新列。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "scripts" ADD COLUMN "task_id" varchar;
  ALTER TABLE "tasks" ADD COLUMN "source_script_id" varchar;
  ALTER TABLE "tasks" ADD COLUMN "source_version" numeric;
  ALTER TABLE "scripts" ADD CONSTRAINT "scripts_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source_script_id_scripts_id_fk" FOREIGN KEY ("source_script_id") REFERENCES "public"."scripts"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "scripts_task_idx" ON "scripts" USING btree ("task_id");
  CREATE INDEX "tasks_source_script_idx" ON "tasks" USING btree ("source_script_id");`)
  for (const task of await rowsOf<TaskRow>(db, sql`SELECT id, owner_id, script_id, version_policy FROM tasks ORDER BY created_at, id`))
    await copyFor(db, task)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261130_120000_task_script_copies' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  UPDATE tasks SET script_id=source_script_id,
    version_policy=jsonb_build_object('type', 'pinned', 'version', source_version)
  WHERE source_script_id IS NOT NULL;
  UPDATE scripts SET task_id=NULL WHERE id IN (SELECT script_id FROM tasks);
  DELETE FROM runs WHERE script_id IN (SELECT id FROM scripts WHERE task_id IS NOT NULL);
  DELETE FROM script_versions WHERE script_id IN (SELECT id FROM scripts WHERE task_id IS NOT NULL);
  DELETE FROM scripts WHERE task_id IS NOT NULL;
  ALTER TABLE "tasks" DROP CONSTRAINT "tasks_source_script_id_scripts_id_fk";
  ALTER TABLE "scripts" DROP CONSTRAINT "scripts_task_id_tasks_id_fk";
  DROP INDEX "tasks_source_script_idx";
  DROP INDEX "scripts_task_idx";
  ALTER TABLE "tasks" DROP COLUMN "source_version";
  ALTER TABLE "tasks" DROP COLUMN "source_script_id";
  ALTER TABLE "scripts" DROP COLUMN "task_id";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261130_100000_fingerprint_os' WHERE id = 1`)
}
