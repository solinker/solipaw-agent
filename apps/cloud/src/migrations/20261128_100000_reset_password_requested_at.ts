import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 只加可空列：运行中的旧版本不读不写这一列，照常读写。
export const effect: MigrationEffect = { compatible: true }

/**
 * Payload 3.94 给认证集合加了 `resetPasswordRequestedAt`（找回密码的申请时间），
 * `users` 和 `admin_users` 各加一列 `reset_password_requested_at`，类型跟同表的 `reset_password_expiration` 一致。
 * `down` 删掉两列。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "users" ADD COLUMN "reset_password_requested_at" timestamp(3) with time zone;
  ALTER TABLE "admin_users" ADD COLUMN "reset_password_requested_at" timestamp with time zone;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261128_100000_reset_password_requested_at' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "admin_users" DROP COLUMN "reset_password_requested_at";
  ALTER TABLE "users" DROP COLUMN "reset_password_requested_at";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261127_110000_fingerprint_labels' WHERE id = 1`)
}
