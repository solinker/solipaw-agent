import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = {
  compatible: false,
  deletes: '脚本里的挑选标准、用词对照和选择依据（criteria、glossary、basis）',
}

/**
 * Site-neutral picking (docs/site-neutral-redesign.md §4): the script IR has no root fields `criteria` and `glossary`
 * any more, and a selection no `basis`; strict validation (`scriptSchema`) refuses them. How an item is picked is the
 * selection's rule alone, which the run always read; the brief and the basis were authoring data the run ignored.
 * Every stored script loses them:
 * - `script_versions.ir`, every version of every user script;
 * - `market_scripts.script`, the copy the marketplace downloads (null while an entry has no executable version);
 * - `solinker_conversation_drafts.draft -> 'script'`, the working copy synced between devices.
 * Scripts without them are left as they are. Patches, step snippets (they carry no basis) and messages are not
 * touched. Nothing is deleted but these fields.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    UPDATE public.script_versions SET ir = ir - 'criteria' - 'glossary'
    WHERE jsonb_typeof(ir) = 'object' AND (ir ? 'criteria' OR ir ? 'glossary');
    UPDATE public.script_versions SET ir = jsonb_set(ir, '{selections}',
      (SELECT jsonb_agg(item - 'basis' ORDER BY at) FROM jsonb_array_elements(ir->'selections') WITH ORDINALITY AS e(item, at)))
    WHERE jsonb_typeof(ir->'selections') = 'array' AND jsonb_path_exists(ir, '$.selections[*].basis');
    UPDATE public.market_scripts SET script = script - 'criteria' - 'glossary'
    WHERE jsonb_typeof(script) = 'object' AND (script ? 'criteria' OR script ? 'glossary');
    UPDATE public.market_scripts SET script = jsonb_set(script, '{selections}',
      (SELECT jsonb_agg(item - 'basis' ORDER BY at) FROM jsonb_array_elements(script->'selections') WITH ORDINALITY AS e(item, at)))
    WHERE jsonb_typeof(script->'selections') = 'array' AND jsonb_path_exists(script, '$.selections[*].basis');
    UPDATE public.solinker_conversation_drafts SET draft = jsonb_set(draft, '{script}', (draft->'script') - 'criteria' - 'glossary')
    WHERE jsonb_typeof(draft->'script') = 'object' AND (draft->'script' ? 'criteria' OR draft->'script' ? 'glossary');
    UPDATE public.solinker_conversation_drafts SET draft = jsonb_set(draft, '{script,selections}',
      (SELECT jsonb_agg(item - 'basis' ORDER BY at) FROM jsonb_array_elements(draft->'script'->'selections') WITH ORDINALITY AS e(item, at)))
    WHERE jsonb_typeof(draft->'script'->'selections') = 'array' AND jsonb_path_exists(draft, '$.script.selections[*].basis');
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261116_100000_remove_script_brief' WHERE id = 1`)
}

/**
 * Gives every stored script `"criteria": []` and `"glossary": []` again, what the previous version requires, and
 * writes that version back. A selection's `basis` is not restored: the previous version takes it as optional and the
 * run never read it.
 */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    UPDATE public.script_versions SET ir = ir || '{"criteria":[],"glossary":[]}'::jsonb
    WHERE jsonb_typeof(ir) = 'object' AND NOT (ir ? 'criteria' AND ir ? 'glossary');
    UPDATE public.market_scripts SET script = script || '{"criteria":[],"glossary":[]}'::jsonb
    WHERE jsonb_typeof(script) = 'object' AND NOT (script ? 'criteria' AND script ? 'glossary');
    UPDATE public.solinker_conversation_drafts SET draft = jsonb_set(draft, '{script}', (draft->'script') || '{"criteria":[],"glossary":[]}'::jsonb)
    WHERE jsonb_typeof(draft->'script') = 'object' AND NOT (draft->'script' ? 'criteria' AND draft->'script' ? 'glossary');
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261115_100000_add_script_brief' WHERE id = 1`)
}
