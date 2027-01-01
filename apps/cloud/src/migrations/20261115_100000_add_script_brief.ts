import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = { compatible: false }

/**
 * The brief's intent layer (docs/addressing-redesign.md L2, R3): the script IR has the required root fields `criteria`
 * (the user's criteria for which item to take) and `glossary` (the user's words for what the page calls otherwise),
 * which strict validation (`scriptSchema`) requires; params may be `sensitive` and selections may cite a `basis`, both
 * optional. Every stored script gets `"criteria": []` and `"glossary": []`, what a script without a brief holds;
 * scripts that already have the fields are left as they are:
 * - `script_versions.ir`, every version of every user script;
 * - `market_scripts.script`, the copy the marketplace downloads (null while an entry has no executable version);
 * - `solinker_conversation_drafts.draft -> 'script'`, the working copy synced between devices.
 * Patches, step snippets (they carry no criteria) and messages are not touched. Nothing is deleted.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    UPDATE public.script_versions SET ir = jsonb_set(ir, '{criteria}', '[]'::jsonb)
    WHERE jsonb_typeof(ir) = 'object' AND NOT (ir ? 'criteria');
    UPDATE public.script_versions SET ir = jsonb_set(ir, '{glossary}', '[]'::jsonb)
    WHERE jsonb_typeof(ir) = 'object' AND NOT (ir ? 'glossary');
    UPDATE public.market_scripts SET script = jsonb_set(script, '{criteria}', '[]'::jsonb)
    WHERE jsonb_typeof(script) = 'object' AND NOT (script ? 'criteria');
    UPDATE public.market_scripts SET script = jsonb_set(script, '{glossary}', '[]'::jsonb)
    WHERE jsonb_typeof(script) = 'object' AND NOT (script ? 'glossary');
    UPDATE public.solinker_conversation_drafts SET draft = jsonb_set(draft, '{script,criteria}', '[]'::jsonb)
    WHERE jsonb_typeof(draft->'script') = 'object' AND NOT (draft->'script' ? 'criteria');
    UPDATE public.solinker_conversation_drafts SET draft = jsonb_set(draft, '{script,glossary}', '[]'::jsonb)
    WHERE jsonb_typeof(draft->'script') = 'object' AND NOT (draft->'script' ? 'glossary');
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261115_100000_add_script_brief' WHERE id = 1`)
}

/**
 * Removes `criteria` and `glossary` again and writes back the previous version. A script that uses the brief (criteria
 * or terms, a selection's `basis`, a `sensitive` param) cannot be expressed without it, so this refuses when any stored
 * script does; restore the backup taken before the deploy instead.
 */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  const used = await db.execute(sql`
    SELECT (SELECT count(*) FROM public.script_versions WHERE jsonb_typeof(ir) = 'object' AND (
        ir->'criteria' <> '[]'::jsonb OR ir->'glossary' <> '[]'::jsonb
        OR jsonb_path_exists(ir, '$.selections[*].basis') OR jsonb_path_exists(ir, '$.params[*].sensitive')))
      + (SELECT count(*) FROM public.market_scripts WHERE jsonb_typeof(script) = 'object' AND (
        script->'criteria' <> '[]'::jsonb OR script->'glossary' <> '[]'::jsonb
        OR jsonb_path_exists(script, '$.selections[*].basis') OR jsonb_path_exists(script, '$.params[*].sensitive')))
      + (SELECT count(*) FROM public.solinker_conversation_drafts WHERE jsonb_typeof(draft->'script') = 'object' AND (
        draft->'script'->'criteria' <> '[]'::jsonb OR draft->'script'->'glossary' <> '[]'::jsonb
        OR jsonb_path_exists(draft->'script', '$.selections[*].basis') OR jsonb_path_exists(draft->'script', '$.params[*].sensitive'))) AS n
  `)
  if (Number((used.rows[0] as { n: number | string }).n) > 0)
    throw new Error('已有脚本用了挑选标准、用语对照或敏感参数，去掉会丢失它们，不提供降级，请从部署前的备份还原。')
  await db.execute(sql`
    UPDATE public.script_versions SET ir = ir - 'criteria' - 'glossary'
    WHERE jsonb_typeof(ir) = 'object' AND (ir ? 'criteria' OR ir ? 'glossary');
    UPDATE public.market_scripts SET script = script - 'criteria' - 'glossary'
    WHERE jsonb_typeof(script) = 'object' AND (script ? 'criteria' OR script ? 'glossary');
    UPDATE public.solinker_conversation_drafts SET draft = jsonb_set(draft, '{script}', (draft->'script') - 'criteria' - 'glossary')
    WHERE jsonb_typeof(draft->'script') = 'object' AND (draft->'script' ? 'criteria' OR draft->'script' ? 'glossary');
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261114_100000_void_old_scripts' WHERE id = 1`)
}
