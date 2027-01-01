import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = { compatible: false }

/**
 * Login blocks (`Script.logins`, docs/authoring-robustness-design.md §4.1): the script IR has a required root field
 * `logins` that strict validation (`scriptSchema`) requires. Every stored script gets `"logins": []`, which is what a
 * script without a login block holds; scripts that already have the field are left as they are:
 * - `script_versions.ir`, every version of every user script;
 * - `market_scripts.script`, the copy the marketplace downloads (null while an entry has no executable version);
 * - `solinker_conversation_drafts.draft -> 'script'`, the working copy synced between devices (not validated on the
 *   server, but the desktop reads it as a `Script`).
 * Patches (`script_versions.patches`), step snippets and messages hold no whole script and are not touched. Nothing is
 * deleted.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    UPDATE public.script_versions SET ir = jsonb_set(ir, '{logins}', '[]'::jsonb)
    WHERE jsonb_typeof(ir) = 'object' AND NOT (ir ? 'logins');
    UPDATE public.market_scripts SET script = jsonb_set(script, '{logins}', '[]'::jsonb)
    WHERE jsonb_typeof(script) = 'object' AND NOT (script ? 'logins');
    UPDATE public.solinker_conversation_drafts SET draft = jsonb_set(draft, '{script,logins}', '[]'::jsonb)
    WHERE jsonb_typeof(draft->'script') = 'object' AND NOT (draft->'script' ? 'logins');
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261113_100000_add_script_logins' WHERE id = 1`)
}

/**
 * Removes `logins` again and writes back the previous version. A script that uses a login block cannot be expressed
 * without it, so this refuses when any stored script has a non-empty `logins`; restore the backup taken before the
 * deploy instead.
 */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  const used = await db.execute(sql`
    SELECT (SELECT count(*) FROM public.script_versions WHERE jsonb_typeof(ir->'logins') = 'array' AND ir->'logins' <> '[]'::jsonb)
      + (SELECT count(*) FROM public.market_scripts WHERE jsonb_typeof(script->'logins') = 'array' AND script->'logins' <> '[]'::jsonb)
      + (SELECT count(*) FROM public.solinker_conversation_drafts
        WHERE jsonb_typeof(draft->'script'->'logins') = 'array' AND draft->'script'->'logins' <> '[]'::jsonb) AS n
  `)
  if (Number((used.rows[0] as { n: number | string }).n) > 0)
    throw new Error('已有脚本用了登录块，去掉 logins 会丢失它们，不提供降级，请从部署前的备份还原。')
  await db.execute(sql`
    UPDATE public.script_versions SET ir = ir - 'logins' WHERE jsonb_typeof(ir) = 'object' AND ir ? 'logins';
    UPDATE public.market_scripts SET script = script - 'logins' WHERE jsonb_typeof(script) = 'object' AND script ? 'logins';
    UPDATE public.solinker_conversation_drafts SET draft = jsonb_set(draft, '{script}', (draft->'script') - 'logins')
    WHERE jsonb_typeof(draft->'script') = 'object' AND draft->'script' ? 'logins';
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261111_100000_add_user_image_files' WHERE id = 1`)
}
