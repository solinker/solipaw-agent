import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE solinker_cloud_transfers (
      owner_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      id uuid NOT NULL,
      conversation_id varchar REFERENCES conversations(id) ON DELETE CASCADE,
      task_id varchar REFERENCES tasks(id) ON DELETE CASCADE,
      state text NOT NULL CHECK (state IN ('pending', 'ready', 'deleted')),
      size bigint NOT NULL DEFAULT 0,
      metadata jsonb,
      digests text[],
      retention_days integer,
      expires_at timestamptz,
      created_ms bigint,
      PRIMARY KEY (owner_id, id),
      CHECK (state = 'deleted' OR (
        num_nonnulls(conversation_id, task_id) = 1 AND size > 0 AND metadata IS NOT NULL AND
        digests IS NOT NULL AND created_ms IS NOT NULL AND
        (task_id IS NULL OR retention_days IS NOT NULL) AND
        (state = 'ready' AND task_id IS NULL OR expires_at IS NOT NULL)
      ))
    );
    CREATE INDEX solinker_transfer_ready ON solinker_cloud_transfers(owner_id, created_ms DESC, id DESC) WHERE state='ready';
    CREATE INDEX solinker_transfer_expiry ON solinker_cloud_transfers(expires_at) WHERE expires_at IS NOT NULL;
    CREATE INDEX solinker_transfer_conversation ON solinker_cloud_transfers(conversation_id);
    CREATE INDEX solinker_transfer_task ON solinker_cloud_transfers(task_id);

    CREATE TABLE solinker_cloud_blocks (
      owner_id integer NOT NULL,
      id uuid NOT NULL,
      part integer NOT NULL CHECK (part >= 0),
      object_key varchar(300) NOT NULL UNIQUE,
      PRIMARY KEY (owner_id, id, part),
      FOREIGN KEY (owner_id, id) REFERENCES solinker_cloud_transfers(owner_id, id) ON DELETE CASCADE
    );
    CREATE TRIGGER solinker_blocks_released AFTER DELETE ON solinker_cloud_blocks
      FOR EACH ROW EXECUTE FUNCTION solinker_conversation_file_released();

    -- Keep the ID to reject stale clients. Drop the index and queue every object in the same transaction.
    CREATE FUNCTION solinker_forget_result() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      DELETE FROM solinker_cloud_blocks WHERE owner_id=OLD.owner_id AND id=OLD.id;
      NEW.metadata := NULL;
      NEW.digests := NULL;
      NEW.retention_days := NULL;
      NEW.expires_at := NULL;
      NEW.created_ms := NULL;
      NEW.size := 0;
      RETURN NEW;
    END $$;
    CREATE TRIGGER solinker_forget_result BEFORE UPDATE OF state ON solinker_cloud_transfers
      FOR EACH ROW WHEN (NEW.state='deleted' AND OLD.state<>'deleted') EXECUTE FUNCTION solinker_forget_result();

    -- Replacing or truncating a reply withdraws its delivery, even if another device has yet to upload it.
    CREATE FUNCTION solinker_withdraw_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      account integer;
      retained jsonb := '[]'::jsonb;
    BEGIN
      IF OLD.role <> 'assistant' THEN RETURN NULL; END IF;
      SELECT owner_id INTO account FROM conversations WHERE id=OLD.conversation_id;
      IF account IS NULL THEN RETURN NULL; END IF;
      IF TG_OP='UPDATE' THEN retained := NEW.message->'parts'; END IF;
      INSERT INTO solinker_cloud_transfers(owner_id, id, conversation_id, state)
        SELECT DISTINCT account, (part#>>'{data,delivery,runId}')::uuid, OLD.conversation_id, 'deleted'
        FROM jsonb_array_elements(OLD.message->'parts') part
        WHERE part->>'type'='data-result'
          AND part#>>'{data,delivery,runId}' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(retained) kept WHERE kept->>'type'='data-result'
            AND kept#>>'{data,delivery,runId}' = part#>>'{data,delivery,runId}')
        ON CONFLICT (owner_id, id) DO UPDATE SET state='deleted'
          WHERE solinker_cloud_transfers.conversation_id=OLD.conversation_id AND solinker_cloud_transfers.state <> 'deleted';
      RETURN NULL;
    END $$;
    CREATE TRIGGER solinker_withdraw_delivery AFTER DELETE OR UPDATE OF message ON solinker_conversation_messages
      FOR EACH ROW EXECUTE FUNCTION solinker_withdraw_delivery();
    UPDATE public.solinker_schema SET version = '20261212_151000_cloud_transfers' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM solinker_cloud_transfers) THEN
        RAISE EXCEPTION '已有采集结果或删除记录，不可直接回滚';
      END IF;
    END $$;
    DROP TRIGGER solinker_withdraw_delivery ON solinker_conversation_messages;
    DROP FUNCTION solinker_withdraw_delivery();
    DROP TABLE solinker_cloud_blocks, solinker_cloud_transfers;
    DROP FUNCTION solinker_forget_result();
    UPDATE public.solinker_schema SET version = '20261212_150000_cloud_quota' WHERE id = 1;
  `)
}
