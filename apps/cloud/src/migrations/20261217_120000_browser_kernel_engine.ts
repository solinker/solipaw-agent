import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TYPE public.enum_browser_kernels_engine AS ENUM ('chromium', 'gecko');
    ALTER TABLE public.browser_kernels RENAME COLUMN chromium TO version;
    ALTER TABLE public.browser_kernels
      ADD COLUMN engine public.enum_browser_kernels_engine NOT NULL DEFAULT 'chromium',
      ADD CONSTRAINT browser_kernel_identity CHECK (
        (engine = 'chromium' AND milestone = 'm' || split_part(version, '.', 1)
          AND version ~ '^[0-9]{2,4}[.]0[.][0-9]+[.][0-9]+$')
        OR
        (engine = 'gecko' AND NOT (mac_x64 OR win_x64 OR linux_x64) AND milestone = 'f' || split_part(version, '.', 1)
          AND version ~ '^[0-9]{2,4}[.]0([.][0-9]+)?$')
      );
    UPDATE public.solinker_schema SET version = '20261217_120000_browser_kernel_engine' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('旧表结构不能表示 Firefox 内核，请从迁移前的备份还原。')
}
