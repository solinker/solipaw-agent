import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = {
  compatible: false,
  deletes: '移除独立提示词增强的模型路由配置和临时限流记录，保留历史用量与账单。',
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE model_policy DROP COLUMN refine_model_id;
    DELETE FROM solinker_model_admission_leases WHERE purpose = 'refine';
    ALTER TABLE solinker_model_admission_leases DROP CONSTRAINT solinker_model_admission_leases_purpose_check;
    ALTER TABLE solinker_model_admission_leases ADD CONSTRAINT solinker_model_admission_leases_purpose_check
      CHECK (purpose IN ('turn','heal','title','admin_probe'));
    DELETE FROM solinker_model_admission_windows WHERE purpose = 'refine';
    ALTER TABLE solinker_model_admission_windows DROP CONSTRAINT solinker_model_admission_windows_purpose_check;
    ALTER TABLE solinker_model_admission_windows ADD CONSTRAINT solinker_model_admission_windows_purpose_check
      CHECK (purpose IN ('turn','heal','title','admin_probe'));
    UPDATE public.solinker_schema SET version = '20261218_160000_retire_refine' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('请恢复升级前的数据库备份。')
}
