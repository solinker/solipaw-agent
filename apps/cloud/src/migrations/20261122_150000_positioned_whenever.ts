import { createHash } from 'node:crypto'
import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// The previous release requires `handlers` in every script (strict validation) and writes `handler` run events.
export const effect: MigrationEffect = {
  compatible: false,
  deletes: '脚本里的中断处理（handlers），连同已有的：出现就处理改为流程里原位的步骤（whenever），旧的不转换',
}

/** Key-sorted JSON, as `stableJson` of `@solipaw/script` on 2026-11-22: the market's content digest (frozen here). */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`)
      .join(',')}}`
  return JSON.stringify(value)
}

/**
 * 出现就处理 where it stands (docs/replay-locator-pick-redesign.md §8, user 2026-11-22): the script IR has no root field
 * `handlers` any more; a `whenever` step in the flow takes its place, in the order the user said it. The user chose a
 * one-time cleanup over a conversion: every stored script loses `handlers`, those it held too.
 * - `script_versions.ir`, every version of every user script;
 * - `market_script_versions.script` of IR versions, with `digest` (sha256 of the key-sorted JSON) computed again, so
 *   that publishing the same script again is still recognised as unchanged;
 * - `solinker_conversation_drafts.draft -> 'script'`, the working copy synced between devices.
 * Run events of type `handler` (`data.handlerId`) become `whenever` on that step, as the client now sends them.
 * Patches, step snippets (steps only) and messages are not touched.
 * `down` is not provided: the handlers are not kept, and the previous release cannot read `whenever` steps.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    UPDATE public.script_versions SET ir = ir - 'handlers'
    WHERE jsonb_typeof(ir) = 'object' AND ir ? 'handlers';
    UPDATE public.solinker_conversation_drafts SET draft = jsonb_set(draft, '{script}', (draft->'script') - 'handlers')
    WHERE jsonb_typeof(draft->'script') = 'object' AND draft->'script' ? 'handlers';
    ALTER TABLE public.solinker_run_events DROP CONSTRAINT solinker_run_events_type_check;
    UPDATE public.solinker_run_events SET type = 'whenever', step_id = left(data->>'handlerId', 32), data = NULL
    WHERE type = 'handler';
    ALTER TABLE public.solinker_run_events ADD CONSTRAINT solinker_run_events_type_check
      CHECK (((type)::text = ANY (ARRAY['step_start', 'step_done', 'healed', 'whenever', 'failure', 'repair', 'pause', 'resume', 'log']::text[])));
  `)
  const { rows } = await db.execute<{ id: string; script: Record<string, unknown> }>(sql`
    SELECT id, script FROM public.market_script_versions
    WHERE kind = 'ir' AND jsonb_typeof(script) = 'object' AND script ? 'handlers'
  `)
  for (const row of rows) {
    const { handlers: _handlers, ...script } = row.script
    const digest = createHash('sha256').update(stableJson(script)).digest('hex')
    await db.execute(sql`UPDATE public.market_script_versions SET script = ${JSON.stringify(script)}::jsonb, digest = ${digest} WHERE id = ${row.id}`)
  }
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261122_150000_positioned_whenever' WHERE id = 1`)
}

export async function down(): Promise<void> {
  throw new Error('脚本里原来的中断处理没有保留，上一个版本也读不了出现就处理步骤，请从部署前的备份还原。')
}
