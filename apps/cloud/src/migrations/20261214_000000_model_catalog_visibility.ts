import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE public.ai_models ADD COLUMN hide_from_unentitled_plans boolean NOT NULL DEFAULT false;
    UPDATE public.solinker_schema SET version = '20261214_000000_model_catalog_visibility' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('请保留模型可见性设置，旧版本可直接使用此数据库。')
}
