import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = {
  compatible: false,
  deletes: '旧结构的脚本连同全部版本、任务（含 Webhook 与投递记录）和运行记录，旧结构的对话草稿和“我的步骤”；市场里旧结构的脚本置空',
}

/**
 * The addressing model (docs/addressing-redesign.md R2): the script IR gains the required root fields `collections`
 * and `selections`, element targets become `{ scope, path }` and list loops go over selections. Scripts stored before
 * it hold `relativeTo`, `within`, `listItem`, pick rules and `items` loops; they are not converted (AGENTS.md MVP
 * policy; the user agreed on 2026-11-12 to void them). A stored script is of the old structure when it has no
 * `collections` field:
 * - every script with such a version is deleted with all its versions, its tasks (cascading to their webhooks and
 *   deliveries) and its runs (cascading to their events and collected rows); conversations keep their messages and
 *   lose the link (`conversations.script_id` is set null);
 * - `market_scripts.script` of such a structure is set to null: the entry shows as not yet available until a new
 *   version is published;
 * - `solinker_conversation_drafts` holding such a script are deleted: the conversation stays, its working copy
 *   starts empty;
 * - `solinker_step_snippets` without `collections` (saved steps of the old shape) are deleted.
 * Users, billing, usage ledger rows (their `run_id` stays a plain marker) and conversation messages are kept.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    WITH voided AS (
      SELECT DISTINCT script_id AS id FROM public.script_versions
      WHERE NOT (jsonb_typeof(ir) = 'object' AND ir ? 'collections')
    ),
    runs AS (DELETE FROM public.runs WHERE script_id IN (SELECT id FROM voided)),
    tasks AS (DELETE FROM public.tasks WHERE script_id IN (SELECT id FROM voided)),
    versions AS (DELETE FROM public.script_versions WHERE script_id IN (SELECT id FROM voided))
    DELETE FROM public.scripts WHERE id IN (SELECT id FROM voided)
  `)
  await db.execute(sql`
    UPDATE public.market_scripts SET script = NULL
    WHERE script IS NOT NULL AND NOT (jsonb_typeof(script) = 'object' AND script ? 'collections');
    DELETE FROM public.solinker_conversation_drafts
    WHERE jsonb_typeof(draft->'script') = 'object' AND NOT (draft->'script' ? 'collections');
    DELETE FROM public.solinker_step_snippets WHERE NOT (snippet ? 'collections');
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261114_100000_void_old_scripts' WHERE id = 1`)
}

export async function down(): Promise<void> {
  throw new Error('作废的旧结构脚本（连同它们的版本、任务、运行记录、草稿和“我的步骤”）无法恢复，请从部署前的备份还原。')
}
