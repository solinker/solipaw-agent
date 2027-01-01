import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Older code reads the names as before; only their text changes.
export const effect: MigrationEffect = {
  compatible: true,
  deletes: '编写对话还在的脚本改用对话标题作名称，和脚本原名相同的任务名称一起改（原来的名称不保留）',
}

/**
 * The script a conversation authored is named after the conversation from now on (user, 2026-11-19): renaming the
 * conversation renames it (`nameScriptAfterConversation`). Before, the name was the title at the first save and never
 * changed, often the opening words of the first message. This names the existing ones after their conversations;
 * tasks still named like their script (left empty when created) follow, as they do on later renames.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    WITH target AS (
      SELECT s.id, s.name AS old, c.title AS name FROM public.conversations c
      JOIN public.scripts s ON s.id = c.script_id AND s.owner_id = c.owner_id
      WHERE s.name <> c.title
    ),
    renamed AS (UPDATE public.tasks t SET name = target.name FROM target WHERE t.script_id = target.id AND t.name = target.old)
    UPDATE public.scripts s SET name = target.name FROM target WHERE s.id = target.id
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261119_110000_name_scripts_after_conversations' WHERE id = 1`)
}

export async function down(): Promise<void> {
  throw new Error('脚本和任务原来的名称没有保留，无法还原，请从部署前的备份还原。')
}
