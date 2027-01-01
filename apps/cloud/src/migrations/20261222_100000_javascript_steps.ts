import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = {
  compatible: false,
  deletes: '清除旧浏览器脚本及其版本、任务、运行结果和关联草稿。保留独立市场包、用户、浏览器资料及计费记录。',
}

// A version chain is indivisible. No version before this migration used JavaScript
// step bodies. A marketplace package has a null script_body and no inline steps.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TEMP TABLE retiring_browser_scripts ON COMMIT DROP AS
      SELECT DISTINCT script_id AS id FROM public.script_versions WHERE script_body IS NOT NULL;
    -- A preserved task may own its own graph, including nested/disabled edges.
    -- Do not silently change business routing or leave a dangling task reference.
    DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM public.tasks root
        CROSS JOIN LATERAL jsonb_path_query(root.workflow, 'lax $.**.taskId'::jsonpath) AS ref(id)
        JOIN public.tasks target ON target.id = (ref.id #>> '{}')
        WHERE root.script_id NOT IN (SELECT id FROM retiring_browser_scripts)
          AND target.script_id IN (SELECT id FROM retiring_browser_scripts)
      ) THEN
        RAISE EXCEPTION '保留任务的编排仍引用旧脚本任务，请先断开相关连线再升级';
      END IF;
    END $$;
    DELETE FROM public.runs WHERE script_id IN (SELECT id FROM retiring_browser_scripts);
    DELETE FROM public.tasks WHERE script_id IN (SELECT id FROM retiring_browser_scripts);
    DELETE FROM public.script_versions WHERE script_id IN (SELECT id FROM retiring_browser_scripts);
    DELETE FROM public.scripts WHERE id IN (SELECT id FROM retiring_browser_scripts);
    DELETE FROM public.solinker_conversation_drafts WHERE (draft->>'scriptId') IN (SELECT id FROM retiring_browser_scripts)
       OR (draft #> '{script,steps}') IS DISTINCT FROM '[]'::jsonb;
    UPDATE public.solinker_schema SET version = '20261222_100000_javascript_steps' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('旧脚本无法从 JavaScript 步骤反推，请从升级前备份还原。')
}
