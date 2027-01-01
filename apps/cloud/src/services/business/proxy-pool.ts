import { createHash, randomUUID } from 'node:crypto'
import type { ServerInputs } from '@solipaw/api'
import {
  chainProblem,
  connectionKey,
  defaultPoolProxyName,
  MAX_POOL_PROXIES,
  MAX_POOL_SOURCES,
  nodeServer,
  proxyNodeSchema,
  type FingerprintProxyExit,
  type ProxyConnection,
  type ProxyPoolCheck,
  type ProxyPoolEntry,
  type ProxyPoolQuality,
  type ProxyPoolSource,
  type ProxyPoolType,
} from '@solipaw/contracts'
import { conflict, invalid, notFound, transaction, type Owner, type Queryable } from './db'
import { decryptProxyPassword, encryptProxyPassword, recordProxyExit } from './fingerprints'

/**
 * 代理配置（docs/proxy-pool-design.md）。密码、节点内容、订阅地址和配置的代理密码同一种加密，明文只经 `secrets` 给桌面端。
 * 出口记在 `solinker_proxy_exits`（按 `proxy_key`），和配置列表共用。
 */
type Input = ServerInputs['proxyPool']
interface Row {
  id: string; name: string; group_name: string | null; server: string; username: string | null; credential_id: string | null
  remark: string | null; check: ProxyPoolCheck | null; quality: ProxyPoolQuality | null; created_at: Date
  upstream_id: string | null; source_id: string | null; source_missing: boolean
  exit: FingerprintProxyExit | null; checked_at: Date | null; used_by: number; chained_by: number
}
const columns = `p.id,p.name,p.group_name,p.server,p.username,p.credential_id,p.remark,p.last_check AS "check",p.quality,p.created_at,
  p.upstream_id,p.source_id,p.source_missing,e.exit,e.checked_at,
  (SELECT count(*)::int FROM solinker_fingerprints f WHERE f.proxy_id=p.id AND f.deleted_at IS NULL) AS used_by,
  (SELECT count(*)::int FROM solinker_proxies c WHERE c.upstream_id=p.id) AS chained_by`
const from = `FROM solinker_proxies p LEFT JOIN solinker_proxy_exits e ON e.owner_id=p.owner_id AND e.proxy_key=p.proxy_key`

const typeOf = (server: string) => server.slice(0, server.indexOf(':')) as ProxyPoolType
const toEntry = (row: Row): ProxyPoolEntry => ({
  id: row.id,
  name: row.name,
  group: row.group_name,
  type: typeOf(row.server),
  server: row.server,
  ...(row.username ? { username: row.username } : {}),
  ...(row.credential_id ? { credentialId: row.credential_id } : {}),
  ...(row.remark ? { remark: row.remark } : {}),
  upstreamId: row.upstream_id,
  source: row.source_id ? { id: row.source_id, missing: row.source_missing } : null,
  createdAt: row.created_at.getTime(),
  check: row.check,
  quality: row.quality,
  exit: row.exit && row.checked_at ? { ...row.exit, checkedAt: row.checked_at.getTime() } : null,
  usedBy: row.used_by,
  chainedBy: row.chained_by,
})

/** 存进表里的样子：原生代理的密码、节点的内容加密，`key` 去重并记出口（节点用内容的摘要，表里的列有长度上限）。 */
type Stored = { server: string; username: string | null; key: string; credentialId: string | null; password: string | null; node: string | null }
function proxyKeyOf(connection: ProxyConnection): { server: string; key: string } {
  if (connection.kind === 'native') {
    const username = connection.server.startsWith('socks4:') ? undefined : connection.username
    return { server: connection.server, key: `${connection.server}#${username ?? ''}` }
  }
  const server = nodeServer(connection.node)
  return { server, key: `${server}#node:${createHash('sha256').update(connectionKey(connection)).digest('hex').slice(0, 32)}` }
}
function stored(connection: ProxyConnection, secret: string): Stored {
  const { server, key } = proxyKeyOf(connection)
  if (connection.kind === 'native') {
    // SOCKS4 没有账号：带了也去掉，和配置里的规则一样。
    const username = connection.server.startsWith('socks4:') ? undefined : connection.username
    if (username && !connection.password) throw invalid(`${connection.server} 有账号但没有密码`, {})
    return {
      server,
      username: username ?? null,
      key,
      credentialId: username ? randomUUID() : null,
      password: username ? encryptProxyPassword(connection.password!, secret) : null,
      node: null,
    }
  }
  return {
    server,
    username: null,
    key,
    credentialId: randomUUID(),
    password: null,
    node: encryptProxyPassword(JSON.stringify(connection.node), secret),
  }
}

async function readEntry(client: Queryable, ownerId: number, id: string) {
  const { rows: [row] } = await client.query<Row>(`SELECT ${columns} ${from} WHERE p.owner_id=$1 AND p.id=$2`, [ownerId, id])
  if (!row) throw notFound('代理')
  return toEntry(row)
}
/** 同一账号的写入排队：上限、重复和链式关系都要看到前一次的结果。 */
const lock = (client: Queryable, ownerId: number) =>
  client.query('SELECT pg_advisory_xact_lock(hashtext($1), $2)', ['solinker_proxies', ownerId])
async function upstreamsOf(client: Queryable, ownerId: number) {
  const { rows } = await client.query<{ id: string; upstream_id: string | null }>(
    'SELECT id,upstream_id FROM solinker_proxies WHERE owner_id=$1', [ownerId])
  return new Map(rows.map((row) => [row.id, row.upstream_id]))
}
function checkChain(id: string | undefined, upstreamId: string | null, upstreams: ReadonlyMap<string, string | null>) {
  const problem = chainProblem(id, upstreamId, upstreams)
  if (problem) throw invalid(problem, {})
}
async function countProxies(client: Queryable, ownerId: number) {
  const { rows: [count] } = await client.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM solinker_proxies WHERE owner_id=$1', [ownerId])
  return count!.count
}

export async function listPoolProxies({ pool, ownerId }: Owner): Promise<ProxyPoolEntry[]> {
  const { rows } = await pool.query<Row>(`SELECT ${columns} ${from} WHERE p.owner_id=$1 ORDER BY p.created_at,p.id`, [ownerId])
  return rows.map(toEntry)
}

export async function searchPoolProxies({ pool, ownerId }: Owner, input: Input['search']) {
  if ('id' in input) return { items: [await readEntry(pool, ownerId, input.id)], hasMore: false }
  const { rows } = await pool.query<Row>(
    `SELECT ${columns} ${from} WHERE p.owner_id=$1 AND ($2::text IS NULL OR p.group_name=$2)
     AND ($3::varchar IS NULL OR p.id > $3) ORDER BY p.id LIMIT $4`,
    [ownerId, input.group ?? null, input.afterId ?? null, input.limit + 1])
  return { items: rows.slice(0, input.limit).map(toEntry), hasMore: rows.length > input.limit }
}

type StoredProxy = Pick<Row, 'id' | 'server' | 'username' | 'credential_id' | 'name' | 'group_name' | 'remark' | 'upstream_id'> & {
  proxy_key: string; password: string | null; node: string | null
}

/** 合并和保存必须共用写锁。地址或账号变更时不把原密码带到新连接上。 */
function applyPoolPatch(current: StoredProxy, patch: Input['patch']): Input['save'] {
  if (patch.connection && current.node) throw invalid('只支持替换原生代理连接', {})
  const keep = !patch.connection || (patch.connection.server === current.server && patch.connection.username === current.username)
  const credentialId = keep && current.credential_id ? current.credential_id : undefined
  const connection: Input['save']['connection'] = patch.connection
    ? { ...patch.connection, credentialId }
    : current.node
      ? { kind: 'node', credentialId }
      : { kind: 'native', server: current.server, username: current.username ?? undefined, credentialId }
  return {
    id: current.id, name: patch.name ?? current.name, remark: patch.remark ?? current.remark ?? undefined,
    group: patch.group === undefined ? current.group_name : patch.group, connection, upstreamId: current.upstream_id,
  }
}

export async function savePoolProxy({ pool, ownerId }: Owner, request: Input['save'] | { patch: Input['patch'] }, secret: string) {
  return transaction(pool, async (client) => {
    await lock(client, ownerId)
    const existingId = 'patch' in request ? request.patch.id : request.id
    let old: StoredProxy | undefined
    if (existingId) {
      const { rows: [row] } = await client.query<StoredProxy>(
        `SELECT id,name,group_name,remark,upstream_id,server,username,proxy_key,credential_id,password,node
         FROM solinker_proxies WHERE id=$1 AND owner_id=$2 FOR UPDATE`,
        [existingId, ownerId])
      if (!row) throw notFound('代理')
      old = row
    }
    const input = 'patch' in request ? applyPoolPatch(old!, request.patch) : request
    const connection = input.connection
    let values: Stored
    if (connection.kind === 'native') {
      const username = connection.server.startsWith('socks4:') ? undefined : connection.username
      const keep = Boolean(username && !connection.password && old && !old.node && old.credential_id && old.password &&
        connection.credentialId === old.credential_id && old.username === username)
      if (username && !connection.password && !keep) throw invalid('请填写代理密码', {})
      values = keep
        ? { server: connection.server, username: username!, key: `${connection.server}#${username}`, credentialId: old!.credential_id, password: old!.password, node: null }
        : stored({ kind: 'native', server: connection.server, ...(username && { username, password: connection.password! }) }, secret)
    } else if (connection.node) {
      values = stored({ kind: 'node', node: connection.node }, secret)
    } else {
      if (!old?.node || connection.credentialId !== old.credential_id) throw invalid('请填写节点内容', {})
      values = { server: old.server, username: null, key: old.proxy_key, credentialId: old.credential_id, password: null, node: old.node }
    }
    const { rows: [same] } = await client.query<{ id: string }>(
      'SELECT id FROM solinker_proxies WHERE owner_id=$1 AND proxy_key=$2', [ownerId, values.key])
    if (same && same.id !== input.id) throw invalid('代理配置里已有同样的代理', {})
    checkChain(input.id, input.upstreamId, await upstreamsOf(client, ownerId))
    const name = input.name ?? defaultPoolProxyName(values.server)
    const row = [name, input.group, values.server, values.username, values.key, values.credentialId, values.password, values.node,
      input.remark || null, input.upstreamId]
    if (input.id) {
      // 连接变了，旧的检测结果不再适用。
      await client.query(
        `UPDATE solinker_proxies SET name=$3,group_name=$4,server=$5,username=$6,
          last_check=CASE WHEN proxy_key=$7 THEN last_check END,quality=CASE WHEN proxy_key=$7 THEN quality END,
          proxy_key=$7,credential_id=$8,password=$9,node=$10,remark=$11,upstream_id=$12,updated_at=clock_timestamp()
         WHERE id=$1 AND owner_id=$2`, [input.id, ownerId, ...row])
      return readEntry(client, ownerId, input.id)
    }
    if (await countProxies(client, ownerId) >= MAX_POOL_PROXIES) throw invalid(`代理配置最多 ${MAX_POOL_PROXIES} 个代理`, {})
    const id = randomUUID()
    await client.query(
      `INSERT INTO solinker_proxies(id,owner_id,name,group_name,server,username,proxy_key,credential_id,password,node,remark,upstream_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [id, ownerId, ...row])
    return readEntry(client, ownerId, id)
  })
}

const insertColumns = 'id,owner_id,name,group_name,server,username,proxy_key,credential_id,password,node,upstream_id,source_id,source_name'
async function insertStored(client: Queryable, ownerId: number, values: Stored, extra: {
  name: string; group: string | null; upstreamId: string | null; sourceId?: string; sourceName?: string
}) {
  await client.query(
    `INSERT INTO solinker_proxies(${insertColumns}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [randomUUID(), ownerId, extra.name, extra.group, values.server, values.username, values.key, values.credentialId, values.password,
      values.node, extra.upstreamId, extra.sourceId ?? null, extra.sourceName ?? null])
}

export async function importPoolProxies({ pool, ownerId }: Owner, input: Input['import'], secret: string) {
  return transaction(pool, async (client) => {
    await lock(client, ownerId)
    if (input.upstreamId && !(await upstreamsOf(client, ownerId)).has(input.upstreamId)) throw invalid('前置代理已不在代理配置中', {})
    const { rows: existing } = await client.query<{ proxy_key: string }>(
      'SELECT proxy_key FROM solinker_proxies WHERE owner_id=$1', [ownerId])
    const keys = new Set(existing.map((row) => row.proxy_key))
    const fresh: { values: Stored; name: string }[] = []
    for (const item of input.items) {
      const values = stored(item.connection, secret)
      if (keys.has(values.key)) continue
      keys.add(values.key)
      fresh.push({ values, name: item.name ?? defaultPoolProxyName(values.server) })
    }
    if (existing.length + fresh.length > MAX_POOL_PROXIES)
      throw invalid(`代理配置最多 ${MAX_POOL_PROXIES} 个代理，还能导入 ${Math.max(0, MAX_POOL_PROXIES - existing.length)} 个`, {})
    // 全都已在池里时不建订阅。
    const sourceId = input.source && fresh.length ? await adoptSource(client, ownerId, input.group, input.source, secret) : null
    for (const item of fresh)
      await insertStored(client, ownerId, item.values, {
        name: item.name, group: input.group, upstreamId: input.upstreamId, ...(sourceId && { sourceId, sourceName: item.name }),
      })
    return { added: fresh.length, skipped: input.items.length - fresh.length }
  })
}

export async function movePoolProxies({ pool, ownerId }: Owner, input: Input['move']) {
  const { rowCount } = await pool.query(
    'UPDATE solinker_proxies SET group_name=$3,updated_at=clock_timestamp() WHERE owner_id=$1 AND id = ANY($2::varchar[])',
    [ownerId, input.ids, input.group])
  return { moved: rowCount ?? 0 }
}

export async function chainPoolProxies({ pool, ownerId }: Owner, input: Input['chain']) {
  return transaction(pool, async (client) => {
    await lock(client, ownerId)
    const upstreams = await upstreamsOf(client, ownerId)
    // 整批先设到图上再逐个检查：同一批里互相成环的也查得出来。
    const ids = input.ids.filter((id) => upstreams.has(id))
    for (const id of ids) upstreams.set(id, input.upstreamId)
    for (const id of ids) checkChain(id, input.upstreamId, upstreams)
    const { rowCount } = await client.query(
      'UPDATE solinker_proxies SET upstream_id=$3,updated_at=clock_timestamp() WHERE owner_id=$1 AND id = ANY($2::varchar[])',
      [ownerId, ids, input.upstreamId])
    return { updated: rowCount ?? 0 }
  })
}

/** 删掉这些代理（调用方已确认没有配置在用、没有批外的代理把它们当前置）。 */
async function deleteProxies(client: Queryable, ownerId: number, ids: readonly string[]) {
  if (!ids.length) return 0
  // 已删除的配置不再引用；同一批里互为前置的先解开。
  await client.query(
    'UPDATE solinker_fingerprints SET proxy_id=NULL WHERE owner_id=$1 AND deleted_at IS NOT NULL AND proxy_id = ANY($2::varchar[])',
    [ownerId, ids])
  await client.query('UPDATE solinker_proxies SET upstream_id=NULL WHERE owner_id=$1 AND id = ANY($2::varchar[])', [ownerId, ids])
  const { rowCount } = await client.query('DELETE FROM solinker_proxies WHERE owner_id=$1 AND id = ANY($2::varchar[])', [ownerId, ids])
  return rowCount ?? 0
}

export async function removePoolProxies({ pool, ownerId }: Owner, input: Input['remove']) {
  return transaction(pool, async (client) => {
    await lock(client, ownerId)
    const { rows: [used] } = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM solinker_fingerprints
       WHERE owner_id=$1 AND deleted_at IS NULL AND proxy_id = ANY($2::varchar[])`, [ownerId, input.ids])
    if (used!.count) throw conflict(`有 ${used!.count} 个配置在用这些代理，请先为这些配置更换代理`, 'in_use')
    const { rows: [chained] } = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM solinker_proxies
       WHERE owner_id=$1 AND upstream_id = ANY($2::varchar[]) AND NOT (id = ANY($2::varchar[]))`, [ownerId, input.ids])
    if (chained!.count) throw conflict(`有 ${chained!.count} 个代理把这些代理设为前置代理，请先更换它们的前置代理`, 'in_use')
    return { removed: await deleteProxies(client, ownerId, input.ids) }
  })
}

export async function poolProxySecrets({ pool, ownerId }: Owner, input: Input['secrets'], secret: string) {
  const { rows } = await pool.query<{
    id: string; name: string; server: string; username: string | null; password: string | null; node: string | null; upstream_id: string | null
  }>('SELECT id,name,server,username,password,node,upstream_id FROM solinker_proxies WHERE owner_id=$1 AND id = ANY($2::varchar[])',
    [ownerId, input.ids])
  const byId = new Map(rows.map((row) => {
    const connection: ProxyConnection = row.node
      ? { kind: 'node', node: proxyNodeSchema.parse(JSON.parse(decryptProxyPassword(row.node, secret))) }
      : {
          kind: 'native',
          server: row.server,
          ...(row.username ? { username: row.username } : {}),
          ...(row.username && row.password ? { password: decryptProxyPassword(row.password, secret) } : {}),
        }
    return [row.id, { id: row.id, name: row.name, type: typeOf(row.server), connection, upstreamId: row.upstream_id }]
  }))
  return input.ids.flatMap((id) => byId.get(id) ?? [])
}

export async function recordPoolChecks(owner: Owner, input: Input['recordChecks']) {
  const { pool, ownerId } = owner
  let recorded = 0
  for (const result of input.results) {
    const { rows: [row] } = await pool.query<{ proxy_key: string }>(
      `UPDATE solinker_proxies SET last_check=$3::jsonb,quality=COALESCE($4::jsonb,quality)
       WHERE owner_id=$1 AND id=$2 RETURNING proxy_key`,
      [ownerId, result.id, JSON.stringify(result.check), result.quality ? JSON.stringify(result.quality) : null])
    if (!row) continue
    recorded += 1
    if (result.exit) await recordProxyExit(owner, { key: row.proxy_key, exit: result.exit })
  }
  return { recorded }
}

// ---- 订阅 ----

interface SourceRow {
  id: string; name: string; host: string; group_name: string | null; auto_refresh: boolean; interval_minutes: number
  fetch_via: string | null; refreshed_at: Date | null; last_error: string | null; count: number; missing: number
}
const sourceColumns = `s.id,s.name,s.host,s.group_name,s.auto_refresh,s.interval_minutes,s.fetch_via,s.refreshed_at,s.last_error,
  (SELECT count(*)::int FROM solinker_proxies p WHERE p.source_id=s.id) AS count,
  (SELECT count(*)::int FROM solinker_proxies p WHERE p.source_id=s.id AND p.source_missing) AS missing`
const toSource = (row: SourceRow): ProxyPoolSource => ({
  id: row.id,
  name: row.name,
  host: row.host,
  group: row.group_name,
  autoRefresh: row.auto_refresh,
  intervalMinutes: row.interval_minutes,
  fetchVia: row.fetch_via,
  refreshedAt: row.refreshed_at?.getTime() ?? null,
  error: row.last_error,
  count: row.count,
  missing: row.missing,
})
async function readSource(client: Queryable, ownerId: number, id: string) {
  const { rows: [row] } = await client.query<SourceRow>(
    `SELECT ${sourceColumns} FROM solinker_proxy_sources s WHERE s.owner_id=$1 AND s.id=$2`, [ownerId, id])
  if (!row) throw notFound('订阅')
  return toSource(row)
}

export async function listPoolSources({ pool, ownerId }: Owner): Promise<ProxyPoolSource[]> {
  const { rows } = await pool.query<SourceRow>(
    `SELECT ${sourceColumns} FROM solinker_proxy_sources s WHERE s.owner_id=$1 ORDER BY s.created_at,s.id`, [ownerId])
  return rows.map(toSource)
}

export async function savePoolSource({ pool, ownerId }: Owner, input: Input['sources']['save'], secret: string) {
  return transaction(pool, async (client) => {
    await lock(client, ownerId)
    if (input.fetchVia && !(await upstreamsOf(client, ownerId)).has(input.fetchVia)) throw invalid('拉取订阅用的代理已不在代理配置中', {})
    const url = input.url ? { host: new URL(input.url).hostname, url: encryptProxyPassword(input.url, secret) } : null
    const values = [input.name, input.group, input.autoRefresh, input.intervalMinutes, input.fetchVia]
    if (input.id) {
      const { rowCount } = await client.query(
        `UPDATE solinker_proxy_sources SET name=$3,group_name=$4,auto_refresh=$5,interval_minutes=$6,fetch_via=$7,
          host=COALESCE($8,host),url=COALESCE($9,url),updated_at=clock_timestamp() WHERE id=$1 AND owner_id=$2`,
        [input.id, ownerId, ...values, url?.host ?? null, url?.url ?? null])
      if (!rowCount) throw notFound('订阅')
      return readSource(client, ownerId, input.id)
    }
    if (!url) throw invalid('请填写订阅地址', {})
    const { rows: [count] } = await client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM solinker_proxy_sources WHERE owner_id=$1', [ownerId])
    if (count!.count >= MAX_POOL_SOURCES) throw invalid(`最多 ${MAX_POOL_SOURCES} 个订阅`, {})
    const id = randomUUID()
    await client.query(
      `INSERT INTO solinker_proxy_sources(id,owner_id,name,group_name,auto_refresh,interval_minutes,fetch_via,host,url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [id, ownerId, ...values, url.host, url.url])
    return readSource(client, ownerId, id)
  })
}

/**
 * 导入时带的订阅（拉取后挑选导入）：同一地址已有订阅时沿用它、改成这次的设置，否则新建；都记为刚更新过。返回订阅 id。
 */
async function adoptSource(
  client: Queryable, ownerId: number, group: string | null, source: NonNullable<Input['import']['source']>, secret: string,
) {
  if (source.fetchVia && !(await upstreamsOf(client, ownerId)).has(source.fetchVia)) throw invalid('拉取订阅用的代理已不在代理配置中', {})
  const { rows } = await client.query<{ id: string; url: string }>('SELECT id,url FROM solinker_proxy_sources WHERE owner_id=$1', [ownerId])
  const same = rows.find((row) => decryptProxyPassword(row.url, secret) === source.url)
  const values = [source.name, group, source.autoRefresh, source.intervalMinutes, source.fetchVia]
  if (same) {
    await client.query(
      `UPDATE solinker_proxy_sources SET name=$3,group_name=$4,auto_refresh=$5,interval_minutes=$6,fetch_via=$7,
        refreshed_at=clock_timestamp(),last_error=NULL,updated_at=clock_timestamp() WHERE id=$1 AND owner_id=$2`,
      [same.id, ownerId, ...values])
    return same.id
  }
  if (rows.length >= MAX_POOL_SOURCES) throw invalid(`最多 ${MAX_POOL_SOURCES} 个订阅`, {})
  const id = randomUUID()
  await client.query(
    `INSERT INTO solinker_proxy_sources(id,owner_id,name,group_name,auto_refresh,interval_minutes,fetch_via,host,url,refreshed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp())`,
    [id, ownerId, ...values, new URL(source.url).hostname, encryptProxyPassword(source.url, secret)])
  return id
}

export async function removePoolSource({ pool, ownerId }: Owner, input: Input['sources']['remove']) {
  return transaction(pool, async (client) => {
    await lock(client, ownerId)
    const { rows } = await client.query<{ id: string; upstream_id: string | null; used: boolean; chained_outside: boolean }>(
      `SELECT p.id,p.upstream_id,
        EXISTS(SELECT 1 FROM solinker_fingerprints f WHERE f.proxy_id=p.id AND f.deleted_at IS NULL) AS used,
        EXISTS(SELECT 1 FROM solinker_proxies c WHERE c.upstream_id=p.id AND c.source_id IS DISTINCT FROM $2) AS chained_outside
       FROM solinker_proxies p WHERE p.owner_id=$1 AND p.source_id=$2`, [ownerId, input.id])
    // 在用的留下，连同它们一路往上的前置代理。
    const upstream = new Map(rows.map((row) => [row.id, row.upstream_id]))
    const keep = new Set<string>()
    for (const row of rows) {
      if (!row.used && !row.chained_outside) continue
      for (let current: string | null | undefined = row.id; current && upstream.has(current) && !keep.has(current); current = upstream.get(current))
        keep.add(current)
    }
    const removed = await deleteProxies(client, ownerId, rows.filter((row) => !keep.has(row.id)).map((row) => row.id))
    const { rowCount } = await client.query('DELETE FROM solinker_proxy_sources WHERE owner_id=$1 AND id=$2', [ownerId, input.id])
    if (!rowCount) throw notFound('订阅')
    return { removed, kept: keep.size }
  })
}

export async function poolSourceSecret({ pool, ownerId }: Owner, input: Input['sources']['secret'], secret: string) {
  const { rows: [row] } = await pool.query<{ id: string; url: string; fetch_via: string | null }>(
    'SELECT id,url,fetch_via FROM solinker_proxy_sources WHERE owner_id=$1 AND id=$2', [ownerId, input.id])
  if (!row) throw notFound('订阅')
  return { id: row.id, url: decryptProxyPassword(row.url, secret), fetchVia: row.fetch_via }
}

/**
 * 一次订阅更新（docs/proxy-pool-design.md “订阅”）：拉到的节点先按名称对上订阅里已有的代理（同名的按先后），再按地址
 * （类型、主机、端口）对上，对上的沿用 id，内容变了检测结果作废；对不上的不加（导入时是用户挑的，新节点要再拉取挑选）；
 * 订阅里已经没有的旧代理标记“订阅中已移除”，不删（可能有配置在用）。和池里别的代理完全相同的节点跳过。
 */
export async function syncPoolSource({ pool, ownerId }: Owner, input: Input['sources']['sync'], secret: string) {
  return transaction(pool, async (client) => {
    await lock(client, ownerId)
    const { rows: [source] } = await client.query<{ id: string }>(
      'SELECT id FROM solinker_proxy_sources WHERE owner_id=$1 AND id=$2 FOR UPDATE', [ownerId, input.id])
    if (!source) throw notFound('订阅')
    if (!input.result.ok) {
      await client.query('UPDATE solinker_proxy_sources SET last_error=$3,updated_at=clock_timestamp() WHERE owner_id=$1 AND id=$2',
        [ownerId, input.id, input.result.error])
      return { updated: 0, missing: 0 }
    }
    type Old = { id: string; name: string; server: string; proxy_key: string; source_name: string | null }
    const { rows: olds } = await client.query<Old>(
      'SELECT id,name,server,proxy_key,source_name FROM solinker_proxies WHERE owner_id=$1 AND source_id=$2 ORDER BY created_at,id',
      [ownerId, input.id])
    const { rows: others } = await client.query<{ proxy_key: string }>(
      'SELECT proxy_key FROM solinker_proxies WHERE owner_id=$1 AND source_id IS DISTINCT FROM $2', [ownerId, input.id])
    const taken = new Set(others.map((row) => row.proxy_key))
    const incoming: { name: string; values: Stored }[] = []
    for (const item of input.result.items) {
      const values = stored(item.connection, secret)
      if (taken.has(values.key)) continue
      taken.add(values.key)
      incoming.push({ name: item.name, values })
    }
    const unmatched = new Set(olds.map((old) => old.id))
    const take = (match: (old: Old) => boolean) => {
      const old = olds.find((row) => unmatched.has(row.id) && match(row))
      if (old) unmatched.delete(old.id)
      return old
    }
    const pairs: { old: Old; item: (typeof incoming)[number] }[] = []
    const rest: typeof incoming = []
    for (const item of incoming) {
      const old = take((row) => row.source_name === item.name)
      if (old) pairs.push({ old, item })
      else rest.push(item)
    }
    for (const item of rest) {
      const old = take((row) => row.server === item.values.server)
      if (old) pairs.push({ old, item })
    }
    // 键在这批里互换时先让开，免得唯一约束在中途冲突。
    const changed = pairs.filter(({ old, item }) => old.proxy_key !== item.values.key)
    for (const { old } of changed)
      await client.query('UPDATE solinker_proxies SET proxy_key=$2 WHERE id=$1', [old.id, `pending:${old.id}`])
    for (const { old, item } of pairs) {
      // 用户没改过名字的跟着订阅改名。
      const name = old.name === (old.source_name ?? old.name) ? item.name : old.name
      if (old.proxy_key !== item.values.key)
        await client.query(
          `UPDATE solinker_proxies SET name=$2,server=$3,username=$4,proxy_key=$5,credential_id=$6,password=$7,node=$8,
            source_name=$9,source_missing=false,last_check=NULL,quality=NULL,updated_at=clock_timestamp() WHERE id=$1`,
          [old.id, name, item.values.server, item.values.username, item.values.key, item.values.credentialId, item.values.password,
            item.values.node, item.name])
      else
        await client.query(
          'UPDATE solinker_proxies SET name=$2,source_name=$3,source_missing=false,updated_at=clock_timestamp() WHERE id=$1',
          [old.id, name, item.name])
    }
    if (unmatched.size)
      await client.query('UPDATE solinker_proxies SET source_missing=true WHERE id = ANY($1::varchar[])', [[...unmatched]])
    await client.query(
      'UPDATE solinker_proxy_sources SET refreshed_at=clock_timestamp(),last_error=NULL,updated_at=clock_timestamp() WHERE id=$1',
      [input.id])
    return { updated: changed.length, missing: unmatched.size }
  })
}

/**
 * 把重新拉取的订阅节点和这个订阅已导入的代理对齐（依次按完整连接键、订阅内原名、地址），供编辑页面回显勾选状态、
 * 标出有更新或已在别处导入的条目，以及订阅里已移除的旧代理。
 */
export async function matchPoolSource({ pool, ownerId }: Owner, input: Input['sources']['match']) {
  const { rows: [source] } = await pool.query<{ id: string }>(
    'SELECT id FROM solinker_proxy_sources WHERE owner_id=$1 AND id=$2', [ownerId, input.id])
  if (!source) throw notFound('订阅')
  type Old = { id: string; server: string; proxy_key: string; source_name: string | null }
  const { rows: olds } = await pool.query<Old>(
    'SELECT id,server,proxy_key,source_name FROM solinker_proxies WHERE owner_id=$1 AND source_id=$2 ORDER BY created_at,id',
    [ownerId, input.id])
  const { rows: others } = await pool.query<{ proxy_key: string }>(
    'SELECT proxy_key FROM solinker_proxies WHERE owner_id=$1 AND source_id IS DISTINCT FROM $2', [ownerId, input.id])
  const otherKeys = new Set(others.map((row) => row.proxy_key))
  const parsed = input.items.map((item) => ({ name: item.name, ...proxyKeyOf(item.connection) }))
  const unmatched = new Set(olds.map((old) => old.id))
  const take = (match: (old: Old) => boolean) => {
    const old = olds.find((row) => unmatched.has(row.id) && match(row))
    if (old) unmatched.delete(old.id)
    return old
  }
  const matches: ({ entryId: string | null; inOther: boolean; changed: boolean } | undefined)[] = new Array(parsed.length)
  for (const [index, item] of parsed.entries()) {
    const old = take((row) => row.proxy_key === item.key)
    if (old) matches[index] = { entryId: old.id, inOther: false, changed: false }
  }
  for (const [index, item] of parsed.entries()) {
    if (matches[index] || otherKeys.has(item.key)) continue
    const old = take((row) => row.source_name === item.name)
    if (old) matches[index] = { entryId: old.id, inOther: false, changed: old.proxy_key !== item.key }
  }
  for (const [index, item] of parsed.entries()) {
    if (matches[index] || otherKeys.has(item.key)) continue
    const old = take((row) => row.server === item.server)
    if (old) matches[index] = { entryId: old.id, inOther: false, changed: old.proxy_key !== item.key }
  }
  return {
    matches: parsed.map((item, index) => matches[index] ?? { entryId: null, inOther: otherKeys.has(item.key), changed: false }),
    missingIds: [...unmatched],
  }
}

/**
 * 按用户重新勾选的结果更新已保存订阅（同一个事务）：更新订阅设置、删除取消勾选且未在用的旧代理、同步保留旧代理的变化、
 * 导入新勾选的节点并标记保留的已移除节点。
 */
export async function applyPoolSource({ pool, ownerId }: Owner, input: Input['sources']['apply'], secret: string) {
  return transaction(pool, async (client) => {
    await lock(client, ownerId)
    const { rows: [source] } = await client.query<{ id: string }>(
      'SELECT id FROM solinker_proxy_sources WHERE owner_id=$1 AND id=$2 FOR UPDATE', [ownerId, input.id])
    if (!source) throw notFound('订阅')

    const upstreams = await upstreamsOf(client, ownerId)
    if (input.fetchVia && !upstreams.has(input.fetchVia)) throw invalid('拉取订阅用的代理已不在代理配置中', {})
    if (input.upstreamId && !upstreams.has(input.upstreamId)) throw invalid('前置代理已不在代理配置中', {})

    type Old = { id: string; name: string; server: string; proxy_key: string; source_name: string | null }
    const { rows: olds } = await client.query<Old>(
      'SELECT id,name,server,proxy_key,source_name FROM solinker_proxies WHERE owner_id=$1 AND source_id=$2 ORDER BY created_at,id',
      [ownerId, input.id])
    const oldById = new Map(olds.map((row) => [row.id, row]))

    const removeSet = new Set(input.removeIds.filter((id) => oldById.has(id)))
    const removeIds = [...removeSet]
    if (input.fetchVia && removeSet.has(input.fetchVia)) throw invalid('不能同时取消导入正在用于拉取订阅的代理', {})
    if (input.upstreamId && removeSet.has(input.upstreamId)) throw invalid('前置代理不能同时被取消导入', {})

    let removed = 0
    if (removeIds.length) {
      const { rows: [used] } = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM solinker_fingerprints
         WHERE owner_id=$1 AND deleted_at IS NULL AND proxy_id = ANY($2::varchar[])`, [ownerId, removeIds])
      if (used!.count) throw conflict(`有 ${used!.count} 个配置在用这些代理，请先为这些配置更换代理`, 'in_use')
      const { rows: [chained] } = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM solinker_proxies
         WHERE owner_id=$1 AND upstream_id = ANY($2::varchar[]) AND NOT (id = ANY($2::varchar[]))`, [ownerId, removeIds])
      if (chained!.count) throw conflict(`有 ${chained!.count} 个代理把这些代理设为前置代理，请先更换它们的前置代理`, 'in_use')
      removed = await deleteProxies(client, ownerId, removeIds)
    }

    const { rows: others } = await client.query<{ proxy_key: string }>(
      'SELECT proxy_key FROM solinker_proxies WHERE owner_id=$1 AND source_id IS DISTINCT FROM $2', [ownerId, input.id])
    const otherKeys = new Set(others.map((row) => row.proxy_key))

    const seenEntryIds = new Set<string>()
    const pairs: { old: Old; name: string; values: Stored }[] = []
    const candidates: { name: string; values: Stored }[] = []
    for (const item of input.selected) {
      const values = stored(item.connection, secret)
      const old = item.entryId && !removeSet.has(item.entryId) && !seenEntryIds.has(item.entryId) ? oldById.get(item.entryId) : undefined
      if (old) {
        seenEntryIds.add(old.id)
        pairs.push({ old, name: item.name, values })
      } else {
        candidates.push({ name: item.name, values })
      }
    }

    const takenByUpdates = new Set(otherKeys)
    for (const old of olds)
      if (!removeSet.has(old.id) && !seenEntryIds.has(old.id)) takenByUpdates.add(old.proxy_key)
    const validPairs: typeof pairs = []
    for (const pair of pairs) {
      if (takenByUpdates.has(pair.values.key)) continue
      takenByUpdates.add(pair.values.key)
      validPairs.push(pair)
    }

    const changed = validPairs.filter(({ old, values }) => old.proxy_key !== values.key)
    for (const { old } of changed)
      await client.query('UPDATE solinker_proxies SET proxy_key=$2 WHERE id=$1', [old.id, `pending:${old.id}`])
    for (const { old, name: sourceName, values } of validPairs) {
      const name = old.name === (old.source_name ?? old.name) ? sourceName : old.name
      if (old.proxy_key !== values.key)
        await client.query(
          `UPDATE solinker_proxies SET name=$2,server=$3,username=$4,proxy_key=$5,credential_id=$6,password=$7,node=$8,
            source_name=$9,source_missing=false,last_check=NULL,quality=NULL,updated_at=clock_timestamp() WHERE id=$1`,
          [old.id, name, values.server, values.username, values.key, values.credentialId, values.password, values.node, sourceName])
      else
        await client.query(
          'UPDATE solinker_proxies SET name=$2,source_name=$3,source_missing=false,updated_at=clock_timestamp() WHERE id=$1',
          [old.id, name, sourceName])
    }

    const missingIds = input.missingIds.filter((id) => oldById.has(id) && !removeSet.has(id) && !seenEntryIds.has(id))
    if (missingIds.length)
      await client.query('UPDATE solinker_proxies SET source_missing=true WHERE owner_id=$1 AND id = ANY($2::varchar[])', [ownerId, missingIds])

    const { rows: currentKeys } = await client.query<{ proxy_key: string }>(
      'SELECT proxy_key FROM solinker_proxies WHERE owner_id=$1', [ownerId])
    const keys = new Set(currentKeys.map((row) => row.proxy_key))
    const fresh: { name: string; values: Stored }[] = []
    for (const item of candidates) {
      if (keys.has(item.values.key)) continue
      keys.add(item.values.key)
      fresh.push(item)
    }
    if (currentKeys.length + fresh.length > MAX_POOL_PROXIES)
      throw invalid(`代理配置最多 ${MAX_POOL_PROXIES} 个代理，还能导入 ${Math.max(0, MAX_POOL_PROXIES - currentKeys.length)} 个`, {})
    for (const item of fresh)
      await insertStored(client, ownerId, item.values, {
        name: item.name, group: input.group, upstreamId: input.upstreamId, sourceId: input.id, sourceName: item.name,
      })

    await client.query(
      `UPDATE solinker_proxy_sources SET name=$3,group_name=$4,auto_refresh=$5,interval_minutes=$6,fetch_via=$7,
        refreshed_at=clock_timestamp(),last_error=NULL,updated_at=clock_timestamp() WHERE id=$1 AND owner_id=$2`,
      [input.id, ownerId, input.name, input.group, input.autoRefresh, input.intervalMinutes, input.fetchVia])

    return {
      added: fresh.length,
      updated: changed.length,
      removed,
      skipped: candidates.length - fresh.length,
    }
  })
}
