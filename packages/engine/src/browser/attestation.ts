import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * 启动校验（Launch Attestation）的管理端侧工具。内核只接受服务器私钥签发的启动票据，
 * 避免内核被抽取后单独使用；契约见 solibrowser `docs/launch-attestation.md` §15。
 *
 * - `payload`：env 对象的 JSON 字符串，内核据此解析配置，也是 `psha` 的哈希输入。
 * - `ticket`：compact JWS（EdDSA/ed25519），claims 里 `psha`/`host_id`/`exp` 由内核校验。
 */

/** env 对象 → 落盘/哈希用的字符串。确定性的一次 `JSON.stringify`，两处调用得同一串。 */
export function serializePayload(environment: unknown): string {
  return JSON.stringify(environment)
}

/** `sha256(payload 字符串)` 的十六进制小写，对应票据 claims 的 `psha`。 */
export function payloadSha256(payloadStr: string): string {
  return createHash('sha256').update(payloadStr, 'utf8').digest('hex')
}

/** 只解码不验签：读 JWS 的 `exp`（秒），用于本地租约缓存的过期时间。无法解析时返回 undefined。 */
export function decodeTicketExp(jws: string): number | undefined {
  const parts = jws.split('.')
  if (parts.length !== 3) return undefined
  try {
    const claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as { exp?: unknown }
    return typeof claims.exp === 'number' && Number.isFinite(claims.exp) ? claims.exp : undefined
  } catch {
    return undefined
  }
}

/** 票据签发入参：psha 绑定本次配置，hostId 绑定本机（算不出时为空串）。 */
export interface TicketInput {
  payloadStr: string
  psha: string
  profileId: string
  hostId: string
}

/** 向服务器请求签发：返回 compact JWS。入参即票据要绑定的三元组。 */
export type TicketSigner = (request: {
  profileId: string
  hostId: string
  payloadSha256: string
}) => Promise<string>

/** 本地租约缓存：键 `${hostId}|${psha}`，值是 JWS，到期即失效。 */
export interface LaunchTicketCache {
  get(key: string): string | undefined
  set(key: string, jws: string, expiresAtMs: number): void
}

/** 在票据真正过期前这么多毫秒就不再复用，避免递给内核一张将要过期的票。 */
const LEASE_SAFETY_MS = 300_000

/**
 * 取一张启动票：先查缓存（未过期直接用），否则向服务器签发并缓存 24h（TTL 由票据 `exp` 决定）。
 * 服务器不可达时让错误冒泡，由调用方按“需登录/续费/离线”处理。
 */
export async function getLaunchTicket(
  input: TicketInput,
  sign: TicketSigner,
  cache?: LaunchTicketCache
): Promise<string> {
  const key = `${input.hostId}|${input.psha}`
  const cached = cache?.get(key)
  if (cached) return cached
  const jws = await sign({ profileId: input.profileId, hostId: input.hostId, payloadSha256: input.psha })
  const exp = decodeTicketExp(jws)
  if (cache && exp) cache.set(key, jws, exp * 1000)
  return jws
}

interface LeaseEntry {
  jws: string
  exp: number
}

/**
 * 文件租约缓存：整份 `{key: {jws, exp}}` 存一个 JSON 文件（0600），读时丢弃已过期项。
 * 调用点在启动路径、量小，故用同步 fs。
 */
export class FileLeaseCache implements LaunchTicketCache {
  private readonly file: string

  constructor(directory: string, filename = 'launch-tickets.json') {
    this.file = path.join(directory, filename)
  }

  private read(): Record<string, LeaseEntry> {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, LeaseEntry>
    } catch {
      return {}
    }
  }

  private write(entries: Record<string, LeaseEntry>): void {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    const temporary = `${this.file}.${process.pid}.tmp`
    writeFileSync(temporary, JSON.stringify(entries), { mode: 0o600 })
    renameSync(temporary, this.file)
  }

  get(key: string): string | undefined {
    const entry = this.read()[key]
    if (!entry) return undefined
    return entry.exp - LEASE_SAFETY_MS > Date.now() ? entry.jws : undefined
  }

  set(key: string, jws: string, expiresAtMs: number): void {
    const entries = this.read()
    const now = Date.now()
    // 顺带清掉其它已过期的键，文件不无限增长。
    for (const [existing, value] of Object.entries(entries)) {
      if (value.exp <= now) delete entries[existing]
    }
    entries[key] = { jws, exp: expiresAtMs }
    this.write(entries)
  }
}
