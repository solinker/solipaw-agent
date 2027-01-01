import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 旧服务允许再次保存已停用的同步项。
export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  // 只改选择，保留显式关闭、未设置和已有快照。合并项 storage 仍同步本地存储。
  await db.execute(sql`
    UPDATE solinker_fingerprints
       SET sync = array_remove(array_replace(sync, 'storage', 'localStorage'), 'indexedDB'),
           revision = revision + 1, updated_at = clock_timestamp()
     WHERE sync && ARRAY['storage', 'indexedDB']::text[];
    UPDATE solinker_fingerprint_sync_defaults
       SET items = array_remove(array_replace(items, 'storage', 'localStorage'), 'indexedDB')
     WHERE items && ARRAY['storage', 'indexedDB']::text[];
    UPDATE public.solinker_schema SET version = '20261213_210000_pause_website_indexeddb' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('无法推断原来的同步选择，不能自动重新开启网站数据库上传。')
}
