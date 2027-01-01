import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE INDEX solinker_usage_dispatch_time_idx ON public.solinker_api_usage_requests
      (dispatched_at DESC) INCLUDE (id, actor_user_id) WHERE dispatched_at IS NOT NULL;
    UPDATE public.solinker_schema SET version = '20261212_180000_usage_spend' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX public.solinker_usage_dispatch_time_idx;
    UPDATE public.solinker_schema SET version = '20261212_171000_redemption_items' WHERE id = 1;
  `)
}
