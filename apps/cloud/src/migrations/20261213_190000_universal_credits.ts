import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = {
  compatible: false,
  deletes: '永久移除历史积分批次的模型限制，保留原批次、有效期、余额、预留、本金标记和流水。',
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Dropping the column also removes both dependent CHECKs. Keep the original lots and allocations in place.
  await db.execute(sql`
    DROP TRIGGER solinker_wallet_scope_immutable ON solinker_wallet_lots;
    ALTER TABLE solinker_wallet_lots DROP COLUMN flash_only;
    CREATE TRIGGER solinker_wallet_principal_immutable BEFORE UPDATE OF principal ON solinker_wallet_lots
      FOR EACH ROW WHEN (OLD.principal<>NEW.principal) EXECUTE FUNCTION solinker_wallet_immutable();
    UPDATE public.solinker_schema SET version = '20261213_190000_universal_credits' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('历史积分批次的模型限制不可还原。请停写后前向修复。')
}
