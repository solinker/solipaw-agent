import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

/**
 * `solinker_schema.compatible_from`: the oldest code version that still runs on this database. The migration
 * runner (`scripts/migrate.ts`) writes it after every batch from the migrations' `effect`; Web admits a database
 * at its own version, or a newer one whose `compatible_from` is at or before it (`admitsDatabase`). Releases built
 * before this migration compare the version exactly, so it is not compatible with them. No data changes.
 */
export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE public.solinker_schema ADD COLUMN compatible_from character varying(80)`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261117_220000_add_schema_compatibility' WHERE id = 1`)
}

export async function down({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE public.solinker_schema DROP COLUMN compatible_from`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261117_160000_add_task_chains' WHERE id = 1`)
}
