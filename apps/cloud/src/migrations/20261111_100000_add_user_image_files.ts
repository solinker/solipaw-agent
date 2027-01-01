import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = { compatible: false }

/**
 * Images in conversation messages (desktop contract 31):
 * - the `user_image` conversation file kind, the images a user puts in a message, PNG, JPEG or WebP up to 2 MiB like the
 *   element and analysis screenshots (the content CHECK of `solinker_conversation_files`; existing rows stay valid);
 * - the words a user sent during a turn (`data-steer` parts of stored replies) now carry `images`: stored parts get
 *   `"images": []`, the shape contract 31 reads. Nothing else in the messages changes and nothing is deleted.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE public.solinker_conversation_files DROP CONSTRAINT solinker_conversation_files_content_check;
    ALTER TABLE public.solinker_conversation_files ADD CONSTRAINT solinker_conversation_files_content_check CHECK (
      (((kind)::text = 'analysis_doc'::text) AND ((content_type)::text = 'text/markdown'::text) AND (size <= 524288))
      OR (((kind)::text = ANY (ARRAY['element_shot'::text, 'analysis_shot'::text, 'user_image'::text]))
        AND ((content_type)::text = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text])) AND (size <= 2097152))
    );
  `)
  await db.execute(sql`
    UPDATE public.solinker_conversation_messages AS stored
    SET message = jsonb_set(stored.message, '{parts}', (
      SELECT jsonb_agg(
        CASE WHEN part->>'type' = 'data-steer' AND jsonb_typeof(part->'data') = 'object' AND NOT (part->'data' ? 'images')
          THEN jsonb_set(part, '{data,images}', '[]'::jsonb) ELSE part END
        ORDER BY position)
      FROM jsonb_array_elements(stored.message->'parts') WITH ORDINALITY AS item(part, position)))
    WHERE stored.role = 'assistant' AND jsonb_typeof(stored.message->'parts') = 'array'
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(stored.message->'parts') AS item(part)
        WHERE part->>'type' = 'data-steer' AND jsonb_typeof(part->'data') = 'object' AND NOT (part->'data' ? 'images'));
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261111_100000_add_user_image_files' WHERE id = 1`)
}

export async function down(): Promise<void> {
  throw new Error('不提供降级，请从部署前的备份还原。')
}
