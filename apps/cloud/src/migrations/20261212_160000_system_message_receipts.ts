import { type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = {
  compatible: false,
  deletes: '将旧的已读位置转换为当前可见公告的逐条已读记录。原时间游标无法从逐条已读状态还原。',
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    -- 定时公告先分配发布编号，到点才可见。两个后台和直接写库都遵循同一发布规则。
    CREATE TABLE solinker_system_message_publications (
      id serial PRIMARY KEY,
      message_id integer NOT NULL UNIQUE REFERENCES system_messages(id) ON DELETE CASCADE
    );
    CREATE FUNCTION solinker_publish_system_message() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'UPDATE' THEN
        IF NEW.published IS NOT DISTINCT FROM OLD.published AND NEW.published_at = OLD.published_at THEN
          RETURN NEW;
        END IF;
        DELETE FROM solinker_system_message_publications WHERE message_id = OLD.id;
      END IF;
      IF NEW.published IS TRUE THEN
        INSERT INTO solinker_system_message_publications(message_id) VALUES (NEW.id);
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER solinker_publish_system_message AFTER INSERT OR UPDATE OF published, published_at ON system_messages
      FOR EACH ROW EXECUTE FUNCTION solinker_publish_system_message();
    INSERT INTO solinker_system_message_publications(message_id)
      SELECT id FROM system_messages WHERE published IS TRUE;

    CREATE TABLE solinker_system_message_receipts (
      user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      publication_id integer NOT NULL REFERENCES solinker_system_message_publications(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, publication_id)
    );
    CREATE INDEX solinker_system_message_receipts_publication ON solinker_system_message_receipts(publication_id);
    INSERT INTO solinker_system_message_receipts(user_id, publication_id)
      SELECT r.user_id, p.id FROM solinker_system_message_reads r
      JOIN system_messages m ON m.published_at <= r.seen_through
      JOIN solinker_system_message_publications p ON p.message_id = m.id
      WHERE m.published_at <= statement_timestamp();
    DROP TABLE solinker_system_message_reads;

    UPDATE public.solinker_schema SET version = '20261212_160000_system_message_receipts' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('逐条已读状态无法用单个时间表示，降级请恢复迁移前的备份。')
}
