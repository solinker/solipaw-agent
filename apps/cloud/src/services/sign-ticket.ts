import { randomUUID, sign as edSign, type KeyObject } from 'node:crypto'

/** 24h 租约（契约 §9）。 */
export const LAUNCH_TICKET_TTL_SECONDS = 86_400

const b64u = (buf: Uint8Array | string): string => Buffer.from(buf as Uint8Array).toString('base64url')

/**
 * 纯 JWS 签发（EdDSA/ed25519），无 entitlement/DB 依赖。服务器过程与测试共用同一份签名
 * 代码，内核只认这样签出的票。契约见 solibrowser `docs/launch-attestation.md` §15.2。
 */
export function signTicket(
  key: KeyObject,
  kid: string,
  input: { hostId: string; payloadSha256: string; profileId: string },
  ttlSeconds: number = LAUNCH_TICKET_TTL_SECONDS
): { ticket: string; expiresAt: string } {
  const now = Math.floor(Date.now() / 1000)
  const exp = now + ttlSeconds
  const header = b64u(JSON.stringify({ alg: 'EdDSA', typ: 'JWT', kid }))
  const claims = b64u(
    JSON.stringify({ host_id: input.hostId, psha: input.payloadSha256, pid: input.profileId, iat: now, exp, jti: randomUUID() })
  )
  const signingInput = `${header}.${claims}`
  const signature = edSign(null, Buffer.from(signingInput), key)
  return { ticket: `${signingInput}.${b64u(signature)}`, expiresAt: new Date(exp * 1000).toISOString() }
}
