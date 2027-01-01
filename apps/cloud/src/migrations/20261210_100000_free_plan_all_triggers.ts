import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// The free plan allows every automatic trigger (docs/subscription-plans-design.md §2): local API and webhook runs count
// against the same monthly runs as everything else. A new published version of the free plan becomes active; it copies the
// active one and drops `concurrentRuns`, which plans no longer have. Older code reads the missing limit as its fallback.
export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  INSERT INTO public.subscription_plan_versions (name,plan_id,revision,published,config)
    SELECT '免费版 v' || r.next, p.id, r.next, true,
      jsonb_set(v.config, '{limits}', ((v.config->'limits') - 'concurrentRuns') || '{"triggers":["schedule","localApi","webhook"]}'::jsonb)
    FROM public.subscription_plans p
    JOIN public.subscription_plan_versions v ON v.id = p.active_version_id
    CROSS JOIN LATERAL (SELECT max(revision) + 1 AS next FROM public.subscription_plan_versions WHERE plan_id = p.id) r
    WHERE p.code = 'free';
  UPDATE public.subscription_plans p SET active_version_id = v.id, updated_at = now()
    FROM public.subscription_plan_versions v
    WHERE p.code = 'free' AND v.plan_id = p.id
      AND v.revision = (SELECT max(revision) FROM public.subscription_plan_versions WHERE plan_id = p.id);`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261210_100000_free_plan_all_triggers' WHERE id = 1`)
}

// Published versions cannot be deleted: the previous free version becomes active again and the new one stays as history.
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  UPDATE public.subscription_plans p SET active_version_id = v.id, updated_at = now()
    FROM public.subscription_plan_versions v
    WHERE p.code = 'free' AND v.plan_id = p.id AND v.published
      AND v.revision = (SELECT max(revision) FROM public.subscription_plan_versions w WHERE w.plan_id = p.id AND w.published AND w.id <> p.active_version_id);`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261209_100000_single_use_redemption_codes' WHERE id = 1`)
}
