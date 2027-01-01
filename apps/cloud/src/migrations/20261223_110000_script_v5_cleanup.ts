import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = {
  compatible: false,
  deletes:
    '删除 v4 及更早结构的浏览器脚本连同全部版本、绑定这些脚本的任务（级联其 Webhook、投递记录与云传输）、运行记录和旧脚本草稿；市场包、会话消息与计费记录保留。',
}

/**
 * Script format v5 (packages/script): steps gain `kind: 'code' | 'ai'`. Existing stored scripts are v4 (steps without
 * `kind`) and are not converted (user-approved one-time cleanup, 2026-12-22). A version chain is indivisible:
 * - scripts with any version whose `script_body` is not a v5 body are deleted together with all their versions,
 *   their tasks (cascading to webhooks, deliveries and cloud transfers) and their runs (cascading to events and
 *   collected rows); conversations keep their messages and lose the link (`conversations.script_id` and
 *   `conversations.source_script_id` are set null);
 * - marketplace-package scripts (`script_body` is null) and v5 bodies are kept, as are market packages;
 * - `solinker_conversation_drafts` bound to such a script or holding an old working copy are deleted: the
 *   conversation stays and its working copy starts empty.
 * Users, usage ledger rows (their `run_id` stays a plain marker) and conversation messages are kept.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TEMP TABLE retiring_old_scripts ON COMMIT DROP AS
      SELECT DISTINCT v.script_id AS id
      FROM public.script_versions v
      WHERE v.script_body IS NOT NULL
        AND NOT (
          CASE
            WHEN jsonb_typeof(v.script_body->'steps') = 'array' THEN
              jsonb_array_length(v.script_body->'steps') > 0
              AND NOT EXISTS (
                SELECT 1 FROM jsonb_array_elements(v.script_body->'steps') AS step
                WHERE step->>'kind' IS NULL OR step->>'kind' NOT IN ('code', 'ai')
              )
            ELSE false
          END
        );
    DELETE FROM public.runs
      WHERE script_id IN (SELECT id FROM retiring_old_scripts)
         OR task_id IN (SELECT id FROM public.tasks WHERE script_id IN (SELECT id FROM retiring_old_scripts));
    DELETE FROM public.tasks WHERE script_id IN (SELECT id FROM retiring_old_scripts);
    DELETE FROM public.script_versions WHERE script_id IN (SELECT id FROM retiring_old_scripts);
    DELETE FROM public.scripts WHERE id IN (SELECT id FROM retiring_old_scripts);
    DELETE FROM public.solinker_conversation_drafts d
      WHERE d.draft->>'scriptId' IN (SELECT id FROM retiring_old_scripts)
         OR (
           jsonb_typeof(d.draft->'script') = 'object'
           AND CASE
             WHEN jsonb_typeof(d.draft->'script'->'steps') = 'array' THEN
               EXISTS (
                 SELECT 1 FROM jsonb_array_elements(d.draft->'script'->'steps') AS step
                 WHERE step->>'kind' IS NULL OR step->>'kind' NOT IN ('code', 'ai')
               )
             ELSE true
           END
         );
    UPDATE public.solinker_schema SET version = '20261223_110000_script_v5_cleanup' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('旧结构脚本及其版本、任务、运行记录和草稿无法从 v5 脚本反推，请从升级前的数据库备份还原。')
}
