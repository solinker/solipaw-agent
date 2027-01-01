import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = {
  compatible: false,
  deletes: '全部对话（conversations，连带消息、草稿和对话文件的记录；桶里的对象留给 cloud:cleanup）',
}

/**
 * Desktop contract 29 replaces the authoring tools (`page_look`, `plan`, `step_do`, `script_edit`, `script_run`, ...);
 * stored assistant messages hold parts of the removed tools (`tool-browser_act` and the others) that the workbench and
 * the contract no longer know, and they are not converted (AGENTS.md MVP policy, the user agreed to clear them).
 * Deleting `conversations` cascades to `solinker_conversation_messages`, `solinker_conversation_drafts` and
 * `solinker_conversation_files` (and `payload_locked_documents_rels`). The trigger on `solinker_conversation_files`
 * queues the object keys of the removed files in `solinker_conversation_file_deletions`; the objects themselves stay
 * in the bucket until `pnpm --filter @solipaw/web cloud:cleanup` runs (deploy/web/README.md). `scripts.conversation_id`
 * is set to null: scripts, versions, tasks, runs, users and billing rows are kept, usage ledger rows keep their
 * `conversation_id` as a plain marker.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`DELETE FROM public.conversations`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261110_120000_clear_old_conversations' WHERE id = 1`)
}

export async function down(): Promise<void> {
  throw new Error('删除的对话无法恢复，请从部署前的备份还原。')
}
