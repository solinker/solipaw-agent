import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

// A catalog identity may have many browser observations. No rows are inferred from legacy labels.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE public.solinker_gpu_samples (
      gpu_id varchar NOT NULL REFERENCES public.fingerprint_gpus(gpu_id) ON UPDATE CASCADE ON DELETE CASCADE,
      sample jsonb NOT NULL,
      engine text GENERATED ALWAYS AS (sample->>'engine') STORED,
      version text GENERATED ALWAYS AS (sample->>'version') STORED,
      PRIMARY KEY (gpu_id, engine, version),
      CHECK (engine IN ('chromium', 'gecko')),
      CHECK (sample->>'source' IS NOT DISTINCT FROM 'measured'),
      CHECK (sample->>'capturedAt' IS NOT NULL)
    );
    UPDATE public.solinker_schema SET version = '20261217_150000_gpu_samples' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('回退会丢失实测样本。旧版本可保留此表运行。')
}
