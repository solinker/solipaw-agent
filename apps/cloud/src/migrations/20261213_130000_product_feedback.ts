import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE solinker_feedback (
      id uuid PRIMARY KEY,
      owner_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 10000),
      images bytea[] NOT NULL CHECK (cardinality(images) <= 6),
      image_count integer GENERATED ALWAYS AS (cardinality(images)) STORED,
      diagnostics jsonb,
      submission_hash text NOT NULL,
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','resolved')),
      note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
      revision integer NOT NULL DEFAULT 1,
      updated_by integer REFERENCES admin_users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT statement_timestamp()
    );
    CREATE INDEX solinker_feedback_owner ON solinker_feedback(owner_id,created_at);
    CREATE INDEX solinker_feedback_recent ON solinker_feedback(created_at DESC,id DESC);
    CREATE INDEX solinker_feedback_status ON solinker_feedback(status,created_at DESC,id DESC);
    UPDATE public.solinker_schema SET version = '20261213_130000_product_feedback' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('用户反馈和处理记录须保留，降级请恢复迁移前的备份。')
}
