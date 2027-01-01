import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = {
  compatible: false,
  deletes: '全部运行记录（runs，连带运行事件和采集的数据行）',
}

/**
 * Desktop contract 28 adds `records` and `anomalies` to run summaries; summaries stored before it fail
 * the new validation and are not converted (AGENTS.md MVP policy). Deleting `runs` cascades to their
 * events (`solinker_run_events`) and collected rows (`solinker_dataset_rows`); usage ledger rows keep
 * their `run_id` as a plain marker.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`DELETE FROM public.runs`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261109_145738_clear_old_runs' WHERE id = 1`)
}

export async function down(): Promise<void> {
  throw new Error('删除的运行记录无法恢复，请从部署前的备份还原。')
}
