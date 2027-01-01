import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 只加新表：运行中的旧版本不读不写它。
export const effect: MigrationEffect = { compatible: true }

/**
 * 配置的占用（`docs/fingerprint-storage-design.md` 的“同一时间只在一台电脑上打开”）：
 * `solinker_fingerprint_leases` 一个配置最多一行，记哪台设备（`devices.id`）从什么时候开始占着、最后一次续期的时间。
 * 是否失效由服务按 `heartbeat_at` 算（`FINGERPRINT_LEASE_TTL_MS`），不靠定时清理。配置或设备删掉时一并删除。
 * `down` 删掉这张表。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "solinker_fingerprint_leases" (
    "fingerprint_id" varchar NOT NULL,
    "device_id" varchar NOT NULL,
    "since" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    "heartbeat_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "solinker_fingerprint_leases_pkey" PRIMARY KEY ("fingerprint_id"),
    CONSTRAINT "solinker_fingerprint_leases_fingerprint_id_fkey" FOREIGN KEY ("fingerprint_id") REFERENCES "public"."solinker_fingerprints"("id") ON DELETE CASCADE,
    CONSTRAINT "solinker_fingerprint_leases_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE CASCADE
  );
  CREATE INDEX "solinker_fingerprint_leases_device_id_idx" ON "solinker_fingerprint_leases" USING btree ("device_id");`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261129_100000_fingerprint_leases' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP TABLE "solinker_fingerprint_leases";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261128_100000_reset_password_requested_at' WHERE id = 1`)
}
