import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 浏览器配置决定是否加载图片。旧 Web 的任务 SQL 仍引用该列，迁移后不能继续运行。
export const effect: MigrationEffect = {
  compatible: false,
  deletes: '任务上已停用的加载图片开关（tasks.load_images），保留任务、运行记录和浏览器配置',
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE public.tasks DROP COLUMN load_images;
    UPDATE public.solinker_schema SET version = '20261213_120000_remove_task_load_images' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('已删除的任务开关无法还原，降级请恢复迁移前的备份。')
}
