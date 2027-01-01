import { randomUUID } from 'node:crypto'
import {
  MAX_FINGERPRINT_LABELS,
  MAX_FINGERPRINT_TAGS,
  type FingerprintAnnotation,
  type FingerprintLabel,
  type ServerInputs,
} from '@solipaw/api'
import { invalid, notFound, transaction, type Owner, type Queryable } from './db'

/** 配置管理的状态和标签（`fingerprintLabelsContract`）。只是列表上的记号：不碰配置的 `revision`。 */
type Input = ServerInputs['fingerprintLabels']
interface AnnotationRow { id: string; status_id: string | null; tag_ids: string[] }

const toAnnotation = (row: AnnotationRow): FingerprintAnnotation => ({ id: row.id, statusId: row.status_id, tagIds: row.tag_ids })
const kindName = (kind: FingerprintLabel['kind']) => (kind === 'status' ? '状态' : '标签')

/** Label creation, deletion and assignment share an owner lock, always acquired before profile row locks. */
const lockLabels = (client: Queryable, ownerId: number) =>
  client.query('SELECT pg_advisory_xact_lock(hashtext($1), $2)', ['solinker_fingerprint_labels', ownerId])

export async function listFingerprintLabels({ pool, ownerId }: Owner): Promise<FingerprintLabel[]> {
  const { rows } = await pool.query<FingerprintLabel>(
    `SELECT id,kind,name,color FROM solinker_fingerprint_labels WHERE owner_id=$1 ORDER BY kind='tag',position`, [ownerId])
  return rows
}

export async function saveFingerprintLabel({ pool, ownerId }: Owner, input: Input['save']): Promise<FingerprintLabel> {
  const name = input.name.trim()
  const color = input.color.toLowerCase()
  return transaction(pool, async (client) => {
    // 同一账号排队：上限、位置和重名都要看到前一次的结果。
    await lockLabels(client, ownerId)
    const { rows: [same] } = await client.query<{ id: string }>(
      'SELECT id FROM solinker_fingerprint_labels WHERE owner_id=$1 AND kind=$2 AND name=$3', [ownerId, input.kind, name])
    if (same && same.id !== input.id) throw invalid(`已有同名${kindName(input.kind)}`, {})
    if (input.id) {
      const { rows: [row] } = await client.query<FingerprintLabel>(
        `UPDATE solinker_fingerprint_labels SET name=$4,color=$5 WHERE id=$1 AND owner_id=$2 AND kind=$3
         RETURNING id,kind,name,color`, [input.id, ownerId, input.kind, name, color])
      if (!row) throw notFound(kindName(input.kind))
      return row
    }
    const { rows: [counts] } = await client.query<{ count: number; position: number }>(
      `SELECT count(*)::int AS count, coalesce(max(position), 0)::int + 1 AS position
       FROM solinker_fingerprint_labels WHERE owner_id=$1 AND kind=$2`, [ownerId, input.kind])
    if (counts!.count >= MAX_FINGERPRINT_LABELS) throw invalid(`${kindName(input.kind)}最多 ${MAX_FINGERPRINT_LABELS} 个`, {})
    const { rows: [row] } = await client.query<FingerprintLabel>(
      `INSERT INTO solinker_fingerprint_labels(id,owner_id,kind,name,color,position) VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id,kind,name,color`, [randomUUID(), ownerId, input.kind, name, color, counts!.position])
    return row!
  })
}

export async function removeFingerprintLabel({ pool, ownerId }: Owner, input: Input['remove']) {
  return transaction(pool, async (client) => {
    await lockLabels(client, ownerId)
    const { rows: [row] } = await client.query<{ kind: FingerprintLabel['kind'] }>(
      'DELETE FROM solinker_fingerprint_labels WHERE id=$1 AND owner_id=$2 RETURNING kind', [input.id, ownerId])
    if (!row) throw notFound('状态或标签')
    // 状态由外键置空；标签存在数组里，这里去掉。
    if (row.kind === 'tag')
      await client.query(
        'UPDATE solinker_fingerprints SET tag_ids=array_remove(tag_ids,$2) WHERE owner_id=$1 AND $2=ANY(tag_ids)', [ownerId, input.id])
    return { removed: true as const }
  })
}

async function readAnnotations(client: Queryable, ownerId: number, ids: readonly string[]) {
  const { rows } = await client.query<AnnotationRow>(
    `SELECT id,status_id,tag_ids FROM solinker_fingerprints WHERE owner_id=$1 AND id = ANY($2::varchar[]) AND deleted_at IS NULL`,
    [ownerId, ids])
  const byId = new Map(rows.map((row) => [row.id, toAnnotation(row)]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

export async function fingerprintAnnotations({ pool, ownerId }: Owner, input: Input['annotations']) {
  return readAnnotations(pool, ownerId, input.ids)
}

export async function annotateFingerprints({ pool, ownerId }: Owner, input: Input['annotate']) {
  const ids = [...new Set(input.ids)]
  const tagIds = input.tagIds && [...new Set(input.tagIds)]
  const delta = input.tagDelta && { add: [...new Set(input.tagDelta.add)], remove: new Set(input.tagDelta.remove) }
  if (delta) {
    if (tagIds) throw invalid('不能同时替换整组标签和增减标签', {})
    if (!delta.add.length && !delta.remove.size) throw invalid('至少添加或移除一个标签', {})
    if (delta.add.some(id => delta.remove.has(id))) throw invalid('同一标签不能同时添加和移除', {})
  }
  return transaction(pool, async (client) => {
    if (input.statusId !== undefined || tagIds || delta) await lockLabels(client, ownerId)
    const tags = [...(tagIds ?? []), ...(delta?.add ?? []), ...(delta?.remove ?? [])]
    const wanted = [...(input.statusId ? [input.statusId] : []), ...tags]
    if (wanted.length) {
      const { rows } = await client.query<{ id: string; kind: FingerprintLabel['kind'] }>(
        'SELECT id,kind FROM solinker_fingerprint_labels WHERE owner_id=$1 AND id = ANY($2::varchar[])', [ownerId, wanted])
      const kinds = new Map(rows.map((row) => [row.id, row.kind]))
      if (input.statusId && kinds.get(input.statusId) !== 'status') throw notFound('状态')
      if (tags.some((id) => kinds.get(id) !== 'tag')) throw notFound('标签')
    }
    const sets: string[] = []
    const params: unknown[] = [ownerId, ids]
    if (input.statusId !== undefined) sets.push(`status_id=$${params.push(input.statusId)}`)
    if (tagIds) sets.push(`tag_ids=$${params.push(tagIds)}::varchar[]`)
    if (delta) {
      // Read the latest per-profile tags only after locking every target in a
      // consistent order. Validate the complete mutation before updating any row.
      const { rows } = await client.query<Pick<AnnotationRow, 'id' | 'tag_ids'>>(
        'SELECT id,tag_ids FROM solinker_fingerprints WHERE owner_id=$1 AND id = ANY($2::varchar[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE',
        [ownerId, ids])
      if (rows.length !== ids.length) throw notFound('配置')
      const next = Object.fromEntries(rows.map(row => {
        const remaining = row.tag_ids.filter(id => !delta.remove.has(id))
        const present = new Set(remaining)
        for (const id of delta.add) if (!present.has(id)) remaining.push(id)
        if (remaining.length > MAX_FINGERPRINT_TAGS) throw invalid('单个配置最多 ' + MAX_FINGERPRINT_TAGS + ' 个标签', {})
        return [row.id, remaining]
      }))
      // The profile-specific arrays are one query parameter, not interpolated SQL.
      sets.push(`tag_ids=ARRAY(SELECT jsonb_array_elements_text($${params.push(JSON.stringify(next))}::jsonb -> solinker_fingerprints.id::text))::varchar[]`)
    }
    if (input.remark !== undefined) {
      const remark = `$${params.push(input.remark.trim() || null)}::varchar`
      sets.push(`revision=revision+(remark IS DISTINCT FROM ${remark})::int`, 'updated_at=clock_timestamp()', `remark=${remark}`)
    }
    if (sets.length) {
      const { rowCount } = await client.query(`UPDATE solinker_fingerprints SET ${sets.join(',')} WHERE owner_id=$1 AND id = ANY($2::varchar[]) AND deleted_at IS NULL`, params)
      if (rowCount !== ids.length) throw notFound('配置')
    }
    return readAnnotations(client, ownerId, ids)
  })
}
