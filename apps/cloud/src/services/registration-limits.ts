import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { APIError } from 'payload'
import { errorResponse } from './api-errors'

/**
 * Per-IP attempt buckets for the public account forms share
 * `solinker_registration_limits`: the key is an HMAC that already includes the scope (registration-ip.ts), and every
 * window is at most 24 hours, which is how long the table keeps a bucket.
 */
export interface AttemptLimits {
  cooldownMs: number
  shortWindowMs: number
  shortWindowAttempts: number
  /** At most 24 hours. */
  longWindowMs: number
  /** At most 10: the table keeps no more timestamps per bucket. */
  longWindowAttempts: number
}

export const REGISTRATION_LIMITS = {
  cooldownMs: 60_000,
  shortWindowMs: 15 * 60_000,
  shortWindowAttempts: 5,
  longWindowMs: 24 * 60 * 60_000,
  longWindowAttempts: 10,
} as const satisfies AttemptLimits

/** Counts failed sign-ins only, so many people behind one address can still sign in; the per-account lockout
 * (Users.ts) still applies. The same failures decide when a sign-in must pass human verification. */
export const LOGIN_FAILURE_LIMITS = {
  cooldownMs: 0,
  shortWindowMs: 15 * 60_000,
  shortWindowAttempts: 10,
  longWindowMs: 15 * 60_000,
  longWindowAttempts: 10,
} as const satisfies AttemptLimits

/** Sign-ins skip human verification until this address has this many failures inside the login window. */
export const LOGIN_HUMAN_CHECK_AFTER_FAILURES = 3

/** Each address also has its own cooldown and daily limit (password-reset.ts); this bounds one sender. */
export const PASSWORD_RESET_LIMITS = {
  cooldownMs: 0,
  shortWindowMs: 15 * 60_000,
  shortWindowAttempts: 5,
  longWindowMs: 24 * 60 * 60_000,
  longWindowAttempts: 10,
} as const satisfies AttemptLimits


export class AttemptRateLimitError extends APIError {
  constructor(message: string, readonly retryAfterSeconds: number) {
    super(message, 429)
  }
}

export class RegistrationRateLimitError extends AttemptRateLimitError {
  constructor(retryAfterSeconds: number) {
    super(`注册尝试过于频繁，请在 ${retryAfterSeconds} 秒后重试`, retryAfterSeconds)
  }
}

export function attemptRateLimitResponse(error: AttemptRateLimitError): Response {
  return errorResponse(error.message, 429, {
    headers: { 'Retry-After': String(error.retryAfterSeconds) },
    details: { retryAfterSeconds: error.retryAfterSeconds },
  })
}

export function attemptRetrySeconds(attempts: number[], now: number, limits: AttemptLimits): number {
  const recent = attempts
    .filter((time) => time > now - limits.longWindowMs)
    .sort((a, b) => a - b)
  const short = recent.filter((time) => time > now - limits.shortWindowMs)
  const waits = [(recent.at(-1) ?? -Infinity) + limits.cooldownMs - now]
  if (short.length >= limits.shortWindowAttempts)
    waits.push(short[short.length - limits.shortWindowAttempts]! + limits.shortWindowMs - now)
  if (recent.length >= limits.longWindowAttempts)
    waits.push(recent[recent.length - limits.longWindowAttempts]! + limits.longWindowMs - now)
  return Math.max(0, Math.ceil(Math.max(...waits) / 1000))
}

export function registrationRetrySeconds(attempts: number[], now: number): number {
  return attemptRetrySeconds(attempts, now, REGISTRATION_LIMITS)
}

export async function consumeRegistrationAttempt(
  pool: PostgresAdapter['pool'],
  ipKey: string
): Promise<void> {
  const { wait } = await updateIPBucket(pool, ipKey, REGISTRATION_LIMITS, '注册服务暂时不可用，请稍后重试', 'consume')
  if (wait) throw new RegistrationRateLimitError(wait)
}

const loginUnavailable = '登录服务暂时不可用，请稍后重试'

/**
 * Refuses a sign-in while this address has too many recent failures; it does not count the attempt. Returns whether
 * the sign-in must pass human verification first.
 */
export async function checkLoginAttempts(
  pool: PostgresAdapter['pool'],
  ipKey: string
): Promise<{ humanCheckRequired: boolean }> {
  const { wait, attempts } = await updateIPBucket(pool, ipKey, LOGIN_FAILURE_LIMITS, loginUnavailable, 'check')
  if (wait) throw new AttemptRateLimitError('登录失败次数过多，请稍后重试', wait)
  return { humanCheckRequired: attempts >= LOGIN_HUMAN_CHECK_AFTER_FAILURES }
}

export async function recordLoginFailure(pool: PostgresAdapter['pool'], ipKey: string): Promise<void> {
  await updateIPBucket(pool, ipKey, LOGIN_FAILURE_LIMITS, loginUnavailable, 'record')
}

export async function consumePasswordResetAttempt(pool: PostgresAdapter['pool'], ipKey: string): Promise<void> {
  const { wait } = await updateIPBucket(pool, ipKey, PASSWORD_RESET_LIMITS, '账号服务暂时不可用，请稍后重试', 'consume')
  if (wait) throw new AttemptRateLimitError('发送过于频繁，请稍后重试', wait)
}

/**
 * A separate committed transaction ensures failed requests still consume the attempt. `consume` adds an attempt
 * unless the bucket is full and returns the wait; `check` only returns the wait; `record` always adds one, keeping
 * the newest timestamps the limits can use. Also returns how many attempts the bucket held inside its long window
 * before this call.
 */
async function updateIPBucket(
  pool: PostgresAdapter['pool'],
  ipKey: string,
  limits: AttemptLimits,
  unavailableMessage: string,
  mode: 'consume' | 'check' | 'record'
): Promise<{ wait: number; attempts: number }> {
  const connect = () => pool.connect()
  let client: Awaited<ReturnType<typeof connect>> | undefined
  let transactionOpen = false
  let retryAfterSeconds = 0
  let attemptCount = 0
  try {
    client = await connect()
    await client.query('BEGIN')
    transactionOpen = true
    await client.query("SET LOCAL lock_timeout = '3s'")
    await client.query("SET LOCAL statement_timeout = '5s'")
    // Bounded expiry maintenance, skipping buckets currently locked by another request.
    await client.query(`DELETE FROM solinker_registration_limits WHERE ip_hash IN (
      SELECT ip_hash FROM solinker_registration_limits
      WHERE updated_at < clock_timestamp() - INTERVAL '24 hours'
      ORDER BY updated_at LIMIT 256 FOR UPDATE SKIP LOCKED
    )`)
    await client.query(
      'INSERT INTO solinker_registration_limits (ip_hash) VALUES ($1) ON CONFLICT DO NOTHING',
      [ipKey]
    )
    const bucket = await client.query<{ attempts: string[] }>(
      'SELECT attempts FROM solinker_registration_limits WHERE ip_hash = $1 FOR UPDATE',
      [ipKey]
    )
    // Read the database clock only after acquiring the row lock: waiting workers cannot use stale time.
    const clock = await client.query<{ now_ms: string }>(
      'SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS now_ms'
    )
    const now = Number(clock.rows[0]!.now_ms)
    const attempts = bucket.rows[0]!.attempts.map(Number).filter(
      (time) => time > now - limits.longWindowMs
    )
    attemptCount = attempts.length
    retryAfterSeconds = attemptRetrySeconds(attempts, now, limits)
    if (mode === 'record' || (mode === 'consume' && !retryAfterSeconds)) {
      await client.query(
        'UPDATE solinker_registration_limits SET attempts = $2::bigint[], updated_at = to_timestamp($3::double precision / 1000) WHERE ip_hash = $1',
        [ipKey, [...attempts, now].slice(-limits.longWindowAttempts), now]
      )
    }
    await client.query('COMMIT')
    transactionOpen = false
  } catch {
    if (client && transactionOpen) {
      try {
        await client.query('ROLLBACK')
        transactionOpen = false
      } catch {
        /* Discard an unusable connection below. */
      }
    }
    throw new APIError(unavailableMessage, 503)
  } finally {
    client?.release(transactionOpen)
  }
  return { wait: retryAfterSeconds, attempts: attemptCount }
}
