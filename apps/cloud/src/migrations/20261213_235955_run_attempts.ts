import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE solinker_run_admissions ADD COLUMN attempt_id uuid;
    UPDATE solinker_run_admissions SET attempt_id = run_id::uuid;
    ALTER TABLE solinker_run_admissions ALTER COLUMN attempt_id SET NOT NULL;

    -- A return may arrive before the request it cancels. New attempts retain the logical run ID.
    CREATE TABLE solinker_run_returns (
      owner_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id varchar NOT NULL,
      run_id varchar NOT NULL,
      attempt_id uuid NOT NULL,
      PRIMARY KEY (owner_id,device_id,run_id,attempt_id)
    );
    UPDATE public.solinker_schema SET version = '20261213_235955_run_attempts' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('回退会丢失已归还的预占尝试，请从迁移前备份恢复。')
}
