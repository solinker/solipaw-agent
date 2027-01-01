import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import type { FingerprintOption, FingerprintRecord, ServerInputs } from '@solipaw/api'
import {
  fingerprintConflictMessage,
  fingerprintSavedProfileSchema,
  fingerprintProxyExitKey,
  fingerprintProxyExitRecordSchema,
  fingerprintStartupProblem,
  fingerprintStartupSchema,
  fingerprintSnapshotItems,
  fingerprintSyncItems,
  fingerprintSyncSelectionSchema,
  newFingerprintSync,
  type FingerprintProfile,
  type FingerprintProxyExit,
  type ProxyPoolCheck,
} from '@solipaw/contracts'
import { rpcError } from '../rpc/base'
import { conflict, invalid, notFound, transaction, type Owner, type Queryable } from './db'
import { assertExtensionsUploaded } from './fingerprint-extensions'
import { checkFingerprintCreation } from './fingerprint-quotas'

/** 配置管理（`docs/fingerprint-storage-design.md`）。代理密码用部署密钥加密保存，只经 `proxyPassword` 返回明文。 */
type Input = ServerInputs['fingerprints']
export async function syncDefaults({ pool, ownerId }: Owner) {
  const { rows } = await pool.query<{ items: string[] }>(
    'SELECT items FROM solinker_fingerprint_sync_defaults WHERE owner_id=$1', [ownerId])
  return fingerprintSyncSelectionSchema.parse(rows[0]?.items ?? newFingerprintSync)
}

export async function setSyncDefaults({ pool, ownerId }: Owner, input: Input['setSyncDefaults']) {
  const items = fingerprintSyncSelectionSchema.parse(input.items)
  await pool.query(
    `INSERT INTO solinker_fingerprint_sync_defaults(owner_id,items) VALUES ($1,$2)
     ON CONFLICT(owner_id) DO UPDATE SET items=excluded.items`, [ownerId, items])
  return items
}

interface Row {
  id: string; serial: number; name: string; remark: string | null; kernel: string | null
  ip_match: FingerprintProfile['ipMatch'] | null; launch_args: FingerprintProfile['launchArgs'] | null
  config: FingerprintProfile['config']; cookies: FingerprintProfile['cookies'] | null
  extensions: FingerprintProfile['extensions'] | null
  sync: string[] | null
  snapshot_revision: number; snapshot_items: string[] | null; snapshot_size: number | null; snapshot_at: Date | null
  startup: unknown
  proxy_credential_id: string | null; revision: number; created_at: Date; opened_at: Date | null
  exit: FingerprintProxyExit | null; checked_at: Date | null
  proxy_id: string | null; proxy_group: string | null
  pool_name: string | null; pool_server: string | null; pool_check: ProxyPoolCheck | null; group_size: number | null
}
const columns = `f.id,f.serial,f.name,f.remark,f.kernel,f.ip_match,f.launch_args,f.config,f.cookies,f.extensions,f.sync,f.startup,f.proxy_credential_id,f.revision,
  f.created_at,f.opened_at,e.exit,e.checked_at,f.proxy_id,f.proxy_group,p.name AS pool_name,p.server AS pool_server,p.last_check AS pool_check,
  s.revision AS snapshot_revision,s.items AS snapshot_items,s.size AS snapshot_size,s.updated_at AS snapshot_at,
  CASE WHEN f.proxy_group IS NOT NULL THEN
    (SELECT count(*)::int FROM solinker_proxies g WHERE g.owner_id=f.owner_id AND g.group_name=f.proxy_group) END AS group_size`
/** 出口：引用池里的代理时是那个代理的；引用分组时启动才确定，没有。 */
const from = `FROM solinker_fingerprints f LEFT JOIN solinker_proxies p ON p.id=f.proxy_id
  LEFT JOIN solinker_fingerprint_snapshots s ON s.fingerprint_id=f.id AND s.owner_id=f.owner_id AND s.object_key IS NOT NULL
  LEFT JOIN solinker_proxy_exits e ON e.owner_id=f.owner_id AND e.proxy_key=COALESCE(p.proxy_key,f.proxy_key) AND f.proxy_group IS NULL`
const MAX_PROXY_EXITS = 1000

const key = (secret: string) => {
  if (!secret) throw new Error('代理密码加密密钥未配置')
  return createHash('sha256').update('solipaw:proxy-password:v1:' + secret).digest()
}
export function encryptProxyPassword(value: string, secret: string): string {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(secret), nonce)
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return 'v1.' + Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url')
}
export function decryptProxyPassword(value: string, secret: string): string {
  const data = Buffer.from(value.slice(3), 'base64url')
  if (!value.startsWith('v1.') || data.length < 29) throw new Error('代理密码格式无效')
  const decipher = createDecipheriv('aes-256-gcm', key(secret), data.subarray(0, 12))
  decipher.setAuthTag(data.subarray(12, 28))
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
}

function startupOf(value: unknown): Pick<FingerprintProfile, 'startup'> {
  const parsed = value ? fingerprintStartupSchema.safeParse(value) : undefined
  return parsed?.success ? { startup: parsed.data } : {}
}
function toProfile(row: Row): FingerprintProfile {
  const proxy = row.config.proxy
  return {
    id: row.id,
    revision: row.revision,
    name: row.name,
    ...(row.remark ? { remark: row.remark } : {}),
    ...(row.ip_match ? { ipMatch: row.ip_match } : {}),
    ...(row.launch_args ? { launchArgs: row.launch_args } : {}),
    ...(row.kernel ? { kernel: row.kernel } : {}),
    ...(row.cookies ? { cookies: row.cookies } : {}),
    ...(row.extensions?.length ? { extensions: row.extensions } : {}),
    // 不认识的项（更新的版本写的）去掉，不让这一版读列表失败。
    ...(row.sync ? { sync: fingerprintSyncItems.filter((item) => row.sync!.includes(item)) } : {}),
    // 更新的版本写的、这一版不认识的方式去掉（按没设置过处理）。
    ...startupOf(row.startup),
    ...(row.proxy_id ? { proxyPool: { kind: 'proxy' as const, id: row.proxy_id } } : {}),
    ...(row.proxy_group ? { proxyPool: { kind: 'group' as const, group: row.proxy_group } } : {}),
    config: proxy?.username && row.proxy_credential_id
      ? { ...row.config, proxy: { ...proxy, credentialId: row.proxy_credential_id } }
      : row.config,
  }
}
const toRecord = (row: Row): FingerprintRecord => ({
  profile: toProfile(row),
  serial: row.serial,
  exit: row.exit && row.checked_at ? { ...row.exit, checkedAt: row.checked_at.getTime() } : null,
  ...(row.proxy_id && row.pool_name && row.pool_server
    ? { proxyPool: { kind: 'proxy' as const, id: row.proxy_id, name: row.pool_name, server: row.pool_server, check: row.pool_check } }
    : {}),
  ...(row.proxy_group ? { proxyPool: { kind: 'group' as const, group: row.proxy_group, size: row.group_size ?? 0 } } : {}),
  createdAt: row.created_at.getTime(),
  openedAt: row.opened_at?.getTime() ?? null,
  ...(row.snapshot_at && row.snapshot_items && row.snapshot_size !== null && {
    snapshot: {
      revision: row.snapshot_revision, size: row.snapshot_size, updatedAt: row.snapshot_at.getTime(),
      items: fingerprintSnapshotItems.filter((item) => row.snapshot_items!.includes(item)),
    },
  }),
})

/** `%`、`_` 和 `\` 按字面匹配。 */
const likePattern = (query: string) => `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`

/** 本机接口使用不可变的序号作游标。页间删除一条配置也不会跳过下一条。 */
export async function searchFingerprints({ pool, ownerId }: Owner, input: Input['search']) {
  const where = 'WHERE f.owner_id=$1 AND f.deleted_at IS NULL'
  if ('serial' in input) {
    const { rows } = await pool.query<Row>(`SELECT ${columns} ${from} ${where} AND f.serial=$2`, [ownerId, input.serial])
    return { items: rows.map(toRecord), total: rows.length, hasMore: false }
  }
  const filter = input.query ? 'AND (f.name ILIKE $2 OR f.remark ILIKE $2)' : ''
  const params = input.query ? [ownerId, likePattern(input.query)] : [ownerId]
  const [page, count] = await Promise.all([
    pool.query<Row>(
      `SELECT ${columns} ${from} ${where} ${filter} AND f.serial > $${params.length + 1}
       ORDER BY f.serial LIMIT $${params.length + 2}`, [...params, input.afterSerial, input.limit + 1]),
    pool.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM solinker_fingerprints f ${where} ${filter}`, params),
  ])
  return { items: page.rows.slice(0, input.limit).map(toRecord), total: count.rows[0]!.total, hasMore: page.rows.length > input.limit }
}

export async function listFingerprints({ pool, ownerId }: Owner, input: Input['list']) {
  const query = input.query?.trim()
  const filter = query
    ? `AND (f.name ILIKE $2 OR f.remark ILIKE $2 OR f.config->'proxy'->>'server' ILIKE $2 OR e.exit->>'ip' ILIKE $2
        OR p.name ILIKE $2 OR p.server ILIKE $2 OR f.proxy_group ILIKE $2)`
    : ''
  const params: unknown[] = query ? [ownerId, likePattern(query)] : [ownerId]
  const offset = (input.page - 1) * input.pageSize
  const [rows, count] = await Promise.all([
    pool.query<Row>(
      `SELECT ${columns} ${from} WHERE f.owner_id=$1 AND f.deleted_at IS NULL ${filter}
       ORDER BY f.serial LIMIT ${input.pageSize} OFFSET ${offset}`, params),
    pool.query<{ total: number }>(
      `SELECT count(*)::int AS total ${from} WHERE f.owner_id=$1 AND f.deleted_at IS NULL ${filter}`, params),
  ])
  return { items: rows.rows.map(toRecord), total: count.rows[0]?.total ?? 0 }
}

export async function fingerprintOptions({ pool, ownerId }: Owner): Promise<FingerprintOption[]> {
  const { rows } = await pool.query<{ id: string; serial: number; name: string; kernel: string | null }>(
    `SELECT id,serial,name,kernel FROM solinker_fingerprints WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY serial`, [ownerId])
  return rows.map(({ kernel, ...row }) => ({ ...row, ...(kernel && { kernel }) }))
}

export async function getFingerprints({ pool, ownerId }: Owner, input: Input['get']) {
  const { rows } = await pool.query<Row>(
    `SELECT ${columns} ${from} WHERE f.owner_id=$1 AND f.id = ANY($2::varchar[]) AND f.deleted_at IS NULL`, [ownerId, input.ids])
  const byId = new Map(rows.map((row) => [row.id, toRecord(row)]))
  return input.ids.flatMap((id) => byId.get(id) ?? [])
}

async function readRecord(client: Queryable, ownerId: number, id: string) {
  const { rows } = await client.query<Row>(`SELECT ${columns} ${from} WHERE f.owner_id=$1 AND f.id=$2`, [ownerId, id])
  return toRecord(rows[0]!)
}

export async function saveFingerprint({ pool, ownerId }: Owner, input: Input['save'], secret: string) {
  // 再校验一次：jsonb 里存的就是契约里的形状。
  const profile = fingerprintSavedProfileSchema.parse(input.profile)
  const problem = fingerprintStartupProblem(profile)
  if (problem) throw invalid(problem, {})
  const { proxy } = profile.config
  return transaction(pool, async (client) => {
    // 同一账号的保存排队：序号、上限和每天新建数都要看到前一次的结果。
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), $2)', ['solinker_fingerprints', ownerId])
    const { rows: [old] } = await client.query<{
      owner_id: number; revision: number; deleted: boolean; proxy_credential_id: string | null; proxy_password: string | null
    }>('SELECT owner_id,revision,deleted_at IS NOT NULL AS deleted,proxy_credential_id,proxy_password FROM solinker_fingerprints WHERE id=$1 FOR UPDATE',
      [profile.id])
    if (old && old.owner_id !== ownerId) throw conflict('此配置 id 已被使用，请新建配置', 'id_reused')
    if (old?.deleted) throw conflict('此配置已被删除，无法保存；请新建配置', 'id_reused')
    if (old && old.revision !== profile.revision) throw conflict(fingerprintConflictMessage, 'stale_version')
    await assertExtensionsUploaded(client, ownerId, profile.extensions ?? [])
    const ref = profile.proxyPool
    if (ref?.kind === 'proxy') {
      const { rows: [found] } = await client.query('SELECT 1 FROM solinker_proxies WHERE id=$1 AND owner_id=$2', [ref.id, ownerId])
      if (!found) throw invalid('代理配置里没有这个代理，可能已被删除', {})
    }
    let credentialId: string | null = null
    let password: string | null = null
    if (proxy?.username) {
      if (input.proxyPassword) {
        credentialId = randomUUID()
        password = encryptProxyPassword(input.proxyPassword, secret)
      } else if (old?.proxy_credential_id && old.proxy_password && proxy.credentialId === old.proxy_credential_id) {
        credentialId = old.proxy_credential_id
        password = old.proxy_password
      } else throw invalid('请填写代理密码', {})
    }
    const config = proxy ? { ...profile.config, proxy: { server: proxy.server, ...(proxy.username ? { username: proxy.username } : {}) } } : profile.config
    const values = [
      profile.name, profile.remark ?? null, profile.kernel ?? null,
      profile.ipMatch ? JSON.stringify(profile.ipMatch) : null, profile.launchArgs ? JSON.stringify(profile.launchArgs) : null,
      JSON.stringify(config), profile.cookies ? JSON.stringify(profile.cookies) : null,
      fingerprintProxyExitKey(proxy), credentialId, password,
      profile.extensions?.length ? JSON.stringify(profile.extensions) : null,
      profile.sync ? [...profile.sync] : null,
      ref?.kind === 'proxy' ? ref.id : null, ref?.kind === 'group' ? ref.group : null,
      profile.startup ? JSON.stringify(profile.startup) : null,
    ]
    if (old) {
      await client.query(
        `UPDATE solinker_fingerprints SET name=$3,remark=$4,kernel=$5,ip_match=$6::jsonb,launch_args=$7::jsonb,config=$8::jsonb,
          cookies=$9::jsonb,proxy_key=$10,proxy_credential_id=$11,proxy_password=$12,extensions=$13::jsonb,sync=$14::text[],proxy_id=$15,proxy_group=$16,startup=$17::jsonb,revision=revision+1,updated_at=clock_timestamp()
         WHERE id=$1 AND owner_id=$2`, [profile.id, ownerId, ...values])
    } else {
      const createdAt = await checkFingerprintCreation(client, ownerId)
      await client.query(
        `INSERT INTO solinker_fingerprints(id,owner_id,name,remark,kernel,ip_match,launch_args,config,cookies,proxy_key,
          proxy_credential_id,proxy_password,extensions,sync,proxy_id,proxy_group,startup,created_at,serial,revision)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11,$12,$13::jsonb,$14::text[],$15,$16,$17::jsonb,COALESCE($18,statement_timestamp()),
           (SELECT coalesce(max(serial),0)+1 FROM solinker_fingerprints WHERE owner_id=$2),1)`,
        [profile.id, ownerId, ...values, createdAt])
    }
    return readRecord(client, ownerId, profile.id)
  })
}

export async function removeFingerprint({ pool, ownerId }: Owner, input: Input['remove']) {
  const { rowCount } = await pool.query(
    `UPDATE solinker_fingerprints SET deleted_at=clock_timestamp(),proxy_credential_id=NULL,proxy_password=NULL,cookies=NULL,proxy_id=NULL
     WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL`, [input.id, ownerId])
  if (!rowCount) throw notFound('配置')
  return { removed: true as const }
}

export async function markFingerprintOpened({ pool, ownerId }: Owner, input: Input['markOpened']) {
  const { rowCount } = await pool.query(
    'UPDATE solinker_fingerprints SET opened_at=clock_timestamp() WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL', [input.id, ownerId])
  if (!rowCount) throw notFound('配置')
  return { opened: true as const }
}

export async function fingerprintProxyPassword({ pool, ownerId }: Owner, input: Input['proxyPassword'], secret: string) {
  const { rows: [row] } = await pool.query<{ proxy_credential_id: string | null; proxy_password: string | null }>(
    'SELECT proxy_credential_id,proxy_password FROM solinker_fingerprints WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL',
    [input.id, ownerId])
  if (!row) throw notFound('配置')
  if (!row.proxy_credential_id || !row.proxy_password) return null
  return { credentialId: row.proxy_credential_id, password: decryptProxyPassword(row.proxy_password, secret) }
}

export async function recordProxyExit({ pool, ownerId }: Owner, input: Input['recordExit']) {
  return transaction(pool, async (client) => {
    const { rows: [row] } = await client.query<{ exit: FingerprintProxyExit; checked_at: Date }>(
      `INSERT INTO solinker_proxy_exits(owner_id,proxy_key,exit) VALUES ($1,$2,$3::jsonb)
       ON CONFLICT (owner_id,proxy_key) DO UPDATE SET exit=EXCLUDED.exit,checked_at=clock_timestamp()
       RETURNING exit,checked_at`, [ownerId, input.key, JSON.stringify(input.exit)])
    await client.query(
      `DELETE FROM solinker_proxy_exits WHERE owner_id=$1 AND proxy_key IN (
        SELECT proxy_key FROM solinker_proxy_exits WHERE owner_id=$1 ORDER BY checked_at DESC OFFSET ${MAX_PROXY_EXITS})`, [ownerId])
    return { key: input.key, exit: fingerprintProxyExitRecordSchema.parse({ ...row!.exit, checkedAt: row!.checked_at.getTime() }) }
  })
}

/** 只接受桌面端（`Authorization: Bearer`）：页面经桌面端改配置，代理密码的明文也只给桌面端。 */
export function requireDesktop(request: Request) {
  if (!/^Bearer\s/i.test(request.headers.get('authorization') ?? ''))
    throw rpcError('FORBIDDEN', '请在桌面端管理配置')
}
