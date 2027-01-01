import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Older dispatch workers do not enforce subscriber-only access.
export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TYPE public.enum_ai_models_access_policy AS ENUM ('all', 'subscriber');
    ALTER TABLE public.ai_models
      ADD COLUMN access_policy public.enum_ai_models_access_policy NOT NULL DEFAULT 'all',
      ADD CONSTRAINT ai_models_platform_access CHECK (audience <> 'platform' OR access_policy = 'all');
    UPDATE public.solinker_schema SET version = '20261213_100000_model_access_policy' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE public.ai_models DROP COLUMN access_policy;
    DROP TYPE public.enum_ai_models_access_policy;
    UPDATE public.solinker_schema SET version = '20261212_195000_preserve_usage_on_model_delete' WHERE id = 1;
  `)
}
