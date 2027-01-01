import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE public.conversations ADD COLUMN desktop boolean NOT NULL DEFAULT false,
      ADD CONSTRAINT desktop_without_browser_script CHECK (NOT desktop OR script_id IS NULL);
    UPDATE public.solinker_schema SET version = '20261221_193000_desktop_conversations' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('旧版无法区分桌面程序对话，请从迁移前的备份还原。')
}
