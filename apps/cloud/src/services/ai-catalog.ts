import { createHash, createPrivateKey, sign } from 'node:crypto'
import { APIError } from 'payload'
import sharp from 'sharp'
import {
  aiCatalogAction, aiCatalogLimit, aiCatalogSchema, aiCatalogSignatureHeader, aiDraftSchema,
  type AiCatalog, type AiCatalogAdmin, type AiProvider,
} from '@solipaw/contracts/ai-catalog'
import { bundledAiCatalog } from '@solipaw/contracts/ai-catalog-seed'
import { postgresTransaction, type DatabaseClient, type DatabasePool } from './postgres-transaction'

function signSnapshot(body: string) {
  try {
    const key = createPrivateKey({
      key: Buffer.from(process.env.AI_CATALOG_SIGNING_KEY ?? '', 'base64'), type: 'pkcs8', format: 'der',
    })
    if (key.asymmetricKeyType === 'ed25519') return sign(null, Buffer.from(body), key).toString('base64url')
  } catch { /* Never return key material or parsing diagnostics to the operator. */ }
  throw new APIError('目录签名密钥不可用，请检查 Cloud 配置。', 409)
}

// The bootstrap migration has no deployment credentials. Only the compiled seed can be signed on read.
export async function publicAiCatalog(pool: DatabasePool, request: Request) {
  const tag = request.headers.get('if-none-match')
  const { rows: [release] } = await pool.query<{ revision: number; body: string; signature: string | null }>(
    `SELECT revision, signature, CASE WHEN $1 = '"catalog-' || revision || '"' THEN NULL ELSE body END AS body
     FROM solipaw_ai_catalog_releases ORDER BY revision DESC LIMIT 1`, [tag])
  if (!release) throw new APIError('尚未发布目录', 503)
  const etag = '"catalog-' + release.revision + '"'
  const headers = new Headers({ ETag: etag, 'Cache-Control': 'public, no-cache', 'Content-Type': 'application/json' })
  if (tag === etag) return new Response(null, { status: 304, headers })
  const signature = release.revision === 1 && release.body === JSON.stringify(bundledAiCatalog)
    ? signSnapshot(release.body) : release.signature
  if (!signature) throw new APIError('目录尚未签名', 503)
  headers.set(aiCatalogSignatureHeader, signature)
  return new Response(release.body, { headers })
}

function visible(providers: AiProvider[]) {
  return providers.filter(p => p.enabled).map(p => ({ ...p, models: p.models.filter(model => model.enabled) }))
}

async function readState(client: DatabaseClient): Promise<AiCatalogAdmin> {
  const { rows } = await client.query(`
    SELECT p.data || jsonb_build_object('models', COALESCE((
      SELECT jsonb_agg(m.data ORDER BY (m.data->>'order')::int, m.id COLLATE "C")
      FROM solipaw_ai_models m WHERE m.provider_id=p.id), '[]'::jsonb)) AS entry
    FROM solipaw_ai_providers p ORDER BY (p.data->>'order')::int,p.id COLLATE "C"`)
  const providers = aiDraftSchema.parse(rows.map(row => row.entry))
  const { rows: releases } = await client.query<AiCatalogAdmin['releases'][number]>(`
    SELECT revision, created_at AS "createdAt", admin_id AS "adminId", note,
      rollback_from AS "rollbackFrom", provider_count AS providers, model_count AS models
    FROM solipaw_ai_catalog_releases ORDER BY revision DESC`)
  const revision = releases[0]!.revision
  const latest = await snapshot(client, revision)
  const token = createHash('sha256').update(JSON.stringify([revision, providers])).digest('hex')
  const previous = new Map(latest.providers.map(p => [p.id, p]))
  const changes: AiCatalogAdmin['changes'] = []
  for (const p of visible(providers)) {
    const old = previous.get(p.id)
    previous.delete(p.id)
    if (JSON.stringify(old) === JSON.stringify(p)) continue
    changes.push({ id: p.id, name: p.name, kind: old ? 'updated' : 'new', protocol: p.protocol,
      previousProtocol: old && old.protocol !== p.protocol ? old.protocol : undefined, baseURL: p.baseURL, keyURL: p.keyURL,
      previousURL: old && old.baseURL !== p.baseURL ? old.baseURL : undefined })
  }
  for (const p of previous.values())
    changes.push({ id: p.id, name: p.name, kind: 'removed', protocol: p.protocol, baseURL: p.baseURL })
  return { providers, token, dirty: changes.length > 0, changes,
    releases: releases.map(r => ({ ...r, createdAt: new Date(r.createdAt).toISOString() })) }
}

export function readAiCatalog(pool: DatabasePool) {
  return postgresTransaction(pool, readState, true)
}

async function snapshot(client: DatabaseClient, revision: number) {
  const result = await client.query<{ body: string }>('SELECT body FROM solipaw_ai_catalog_releases WHERE revision=$1', [revision])
  if (!result.rows[0]) throw new APIError('发布记录不存在', 404)
  return aiCatalogSchema.parse(JSON.parse(result.rows[0].body))
}

async function normalizeLogo(data: string) {
  try {
    const logo = await sharp(Buffer.from(data.split(',')[1]!, 'base64'), { limitInputPixels: 256 * 256 })
      .resize(96, 96, { fit: 'inside', withoutEnlargement: true }).png({ palette: true }).toBuffer()
    if (logo.byteLength <= 16000) return 'data:image/png;base64,' + logo.toString('base64')
  } catch { /* ignore decoder details */ }
  throw new APIError('图标无效或过大，请选择小尺寸 PNG 图标。', 400)
}

export async function changeAiCatalog(pool: DatabasePool, adminId: number, raw: unknown) {
  const input = aiCatalogAction.parse(raw)
  if (input.action === 'saveProvider' && input.provider.logo)
    input.provider.logo = await normalizeLogo(input.provider.logo)
  return postgresTransaction(pool, async client => {
    // Serialize publication and all draft edits. Reject a stale tab even when the changed row is different.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('solipaw_ai_catalog'))")
    const before = await readState(client)
    if (before.token !== input.token) throw new APIError('目录已被其他管理员更新，请刷新后重新核对。', 409)
    const find = (id: string) => before.providers.find(p => p.id === id)
    switch (input.action) {
      case 'saveProvider': {
        const p = input.provider
        if (!!find(p.id) === input.create) throw new APIError('服务商标识重复或记录已不存在。', 409)
        if (before.providers.some(row => row.id !== p.id && row.baseURL === p.baseURL))
          throw new APIError('该接口地址已在目录中。', 409)
        await client.query(`INSERT INTO solipaw_ai_providers(id,data) VALUES ($1,$2)
          ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data`, [p.id, p])
        break
      }
      case 'deleteProvider':
        if (!find(input.id)) throw new APIError('找不到该服务商。', 404)
        await client.query('DELETE FROM solipaw_ai_providers WHERE id=$1', [input.id])
        break
      case 'saveModel': {
        const { providerId, previousId, model } = input
        const owner = find(providerId)
        if (!owner || (previousId && !owner.models.some(entry => entry.id === previousId)))
          throw new APIError('找不到该服务商或模型。', 404)
        if (owner.models.some(entry => entry.id === model.id && entry.id !== previousId))
          throw new APIError('该服务商已有同名模型 ID。', 409)
        if (previousId) await client.query('UPDATE solipaw_ai_models SET id=$3,data=$4 WHERE provider_id=$1 AND id=$2',
          [providerId, previousId, model.id, model])
        else await client.query('INSERT INTO solipaw_ai_models(provider_id,id,data) VALUES ($1,$2,$3)', [providerId, model.id, model])
        break
      }
      case 'deleteModel':
        if (!(await client.query('DELETE FROM solipaw_ai_models WHERE provider_id=$1 AND id=$2', [input.providerId, input.id])).rowCount)
          throw new APIError('找不到该模型。', 404)
        break
      case 'rollback':
      case 'publish': {
        const latest = before.releases[0]!.revision
        const target = input.action === 'rollback' ? input.revision : null
        if (target === latest || (!target && !before.dirty)) throw new APIError('当前没有需要发布的变更。', 409)
        const providers = target ? (await snapshot(client, target)).providers : visible(before.providers)
        const release: AiCatalog = aiCatalogSchema.parse({ revision: latest + 1, schemaVersion: 1, providers })
        const body = JSON.stringify(release)
        if (Buffer.byteLength(body) > aiCatalogLimit) throw new APIError('目录超过 2 MB，请减少图标或模型数量。', 400)
        await client.query(`INSERT INTO solipaw_ai_catalog_releases
          (revision,admin_id,note,rollback_from,body,signature,provider_count,model_count) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [release.revision, adminId, input.note, target, body, signSnapshot(body),
            providers.length, providers.reduce((sum, p) => sum + p.models.length, 0)])
        break
      }
    }
    return readState(client)
  })
}
