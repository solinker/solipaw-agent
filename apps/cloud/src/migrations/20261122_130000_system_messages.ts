import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Only new tables and a nullable column; the running release never reads them.
export const effect: MigrationEffect = { compatible: true }

/**
 * 消息中心（2026-11-22）：后台“系统消息”集合，加每个用户的已读位置（打开消息中心时看到的最新一条的发布时间）。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "system_messages" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"body" varchar NOT NULL,
  	"published_at" timestamp(3) with time zone NOT NULL,
  	"published" boolean DEFAULT false,
  	"action_label" varchar,
  	"action_url" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "system_messages_id" integer;
  CREATE INDEX "system_messages_published_at_idx" ON "system_messages" USING btree ("published_at");
  CREATE INDEX "system_messages_published_idx" ON "system_messages" USING btree ("published");
  CREATE INDEX "system_messages_updated_at_idx" ON "system_messages" USING btree ("updated_at");
  CREATE INDEX "system_messages_created_at_idx" ON "system_messages" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_system_messages_fk" FOREIGN KEY ("system_messages_id") REFERENCES "public"."system_messages"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_system_messages_id_idx" ON "payload_locked_documents_rels" USING btree ("system_messages_id");
  CREATE TABLE "solinker_system_message_reads" (
  	"user_id" integer PRIMARY KEY NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  	"seen_through" timestamp(3) with time zone NOT NULL
  );
  UPDATE public.solinker_schema SET version = '20261122_130000_system_messages' WHERE id = 1;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "solinker_system_message_reads";
   ALTER TABLE "system_messages" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "system_messages" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_system_messages_fk";
  
  DROP INDEX "payload_locked_documents_rels_system_messages_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "system_messages_id";
  UPDATE public.solinker_schema SET version = '20261122_120000_linux_fingerprint_gpus' WHERE id = 1;`)
}
