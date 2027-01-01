import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 只放宽取值：旧版本只写 crx、folder，照常可用；读到新取值时只影响显示。
export const effect: MigrationEffect = { compatible: true }

/**
 * 扩展的来源加上 `zip`（本机 .zip）和 `store`（Chrome 应用商店），见 docs/fingerprint-extensions.md#添加。
 * `down` 把这两种改回 `crx` 再收紧约束。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "solinker_fingerprint_extensions" DROP CONSTRAINT IF EXISTS "solinker_fingerprint_extensions_source_check";
  ALTER TABLE "solinker_fingerprint_extensions" ADD CONSTRAINT "solinker_fingerprint_extensions_source_check"
    CHECK ("source" IN ('crx', 'zip', 'folder', 'store'));
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261201_100000_fingerprint_extension_sources' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "solinker_fingerprint_extensions" DROP CONSTRAINT IF EXISTS "solinker_fingerprint_extensions_source_check";
  UPDATE "solinker_fingerprint_extensions" SET "source" = 'crx' WHERE "source" IN ('zip', 'store');
  ALTER TABLE "solinker_fingerprint_extensions" ADD CONSTRAINT "solinker_fingerprint_extensions_source_check"
    CHECK ("source" IN ('crx', 'folder'));
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261130_130000_fingerprint_extensions' WHERE id = 1`)
}
