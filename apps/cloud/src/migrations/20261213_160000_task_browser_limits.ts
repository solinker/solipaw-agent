import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Older plan editors cannot publish the new field and would discard it when creating revisions.
export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    -- Publish from the active version. Preserve all drafts, frozen purchases and operator customizations.
    WITH tiers(code,cap) AS (VALUES ('free',2),('member.personal',5),('member.professional',10),('member.max',20)),
    published AS (
      INSERT INTO public.subscription_plan_versions (name,plan_id,revision,published,config)
        SELECT left(p.name,80) || ' · v' || r.next,p.id,r.next,true,
          jsonb_set(v.config,'{limits,maxTaskBrowsers}',to_jsonb(t.cap))
        FROM public.subscription_plans p JOIN tiers t ON t.code=p.code
        JOIN public.subscription_plan_versions v ON v.id=p.active_version_id AND v.plan_id=p.id AND v.published
        CROSS JOIN LATERAL (SELECT max(revision)+1 AS next FROM public.subscription_plan_versions WHERE plan_id=p.id) r
        WHERE NOT (v.config->'limits' ? 'maxTaskBrowsers')
      RETURNING id,plan_id
    )
    UPDATE public.subscription_plans p SET active_version_id=v.id,updated_at=now()
      FROM published v WHERE v.plan_id=p.id;
    UPDATE public.solinker_schema SET version = '20261213_160000_task_browser_limits' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('请保留已发布版本，通过新套餐版本调整单任务浏览器数量。')
}
