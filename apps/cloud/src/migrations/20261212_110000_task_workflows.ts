import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = {
  compatible: false,
  deletes: '将共享连线和汇聚设置展开为每个起点独立的流程，删除原连线表和 tasks.upstream_mode。迁移后不同流程的编辑无法合并回旧结构。',
}

/** Keep every entry's reachable graph, including disabled branches. UNION visits each (entry, task)
 * just once even when a large diamond has many paths. The old graph cannot represent independent edits. */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE tasks ADD COLUMN workflow jsonb NOT NULL DEFAULT '{"next":[],"nodes":[]}'::jsonb;

    DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM solinker_task_links l
        JOIN tasks a ON a.id=l.from_task_id JOIN tasks b ON b.id=l.to_task_id
        WHERE a.owner_id<>b.owner_id OR a.device_id<>b.device_id
      ) THEN RAISE EXCEPTION '任务连线跨账号或设备，请先修正原数据'; END IF;
    END $$;

    WITH RECURSIVE reachable(entry, target) AS (
      SELECT from_task_id, to_task_id FROM solinker_task_links
      UNION
      SELECT r.entry, l.to_task_id FROM reachable r JOIN solinker_task_links l ON l.from_task_id=r.target
    ), outgoing AS (
      SELECT l.from_task_id, jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id',l.id,'taskId',l.to_task_id,'label',l.label,'enabled',l.enabled,'on',l.on_status,
        'withData',l.with_data,'timing',l.timing,'inputs',l.inputs,'delaySeconds',l.delay_seconds,
        'browserMode',l.browser_mode,'retry',l.retry,'onFailure',l.on_failure,'vars',l.vars
      )) || jsonb_build_object('eachRow',l.each_row,'when',l.when_cond,'rowFilter',l.row_filter)
        ORDER BY l.position,l.id) AS links
      FROM solinker_task_links l GROUP BY l.from_task_id
    ), graphs AS (
      SELECT r.entry, jsonb_agg(jsonb_build_object(
        'taskId',t.id,'upstreamMode',t.upstream_mode,'next',coalesce(o.links,'[]'::jsonb)
      ) ORDER BY t.id) AS nodes
      FROM reachable r JOIN tasks t ON t.id=r.target LEFT JOIN outgoing o ON o.from_task_id=t.id
      GROUP BY r.entry
    )
    UPDATE tasks t SET workflow=jsonb_build_object('next',o.links,'nodes',g.nodes)
    FROM graphs g JOIN outgoing o ON o.from_task_id=g.entry WHERE t.id=g.entry;

    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM tasks WHERE workflow->'nodes' @> jsonb_build_array(jsonb_build_object('taskId',id)))
      THEN RAISE EXCEPTION '任务连线存在循环，请先修正原数据'; END IF;
    END $$;

    DROP TABLE solinker_task_links;
    ALTER TABLE tasks DROP COLUMN upstream_mode;
    DROP TYPE enum_tasks_upstream_mode;
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261212_110000_task_workflows' WHERE id = 1`)
}

export async function down(_: MigrateDownArgs): Promise<void> {
  throw new Error('独立编排无法无损还原为共享连线，请从迁移前备份恢复')
}
