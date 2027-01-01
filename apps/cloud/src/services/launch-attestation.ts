import { createPrivateKey, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ORPCError } from '@orpc/server'
import type { ServerInputs } from '@solipaw/api'
import { signTicket } from './sign-ticket'

/**
 * 启动校验票据的服务器签发。内核只认服务器私钥签出的 compact JWS（EdDSA/ed25519），
 * 据此拒绝被抽取后单独使用。契约见 solibrowser `docs/launch-attestation.md` §15。
 *
 * 私钥从 env 读：`LAUNCH_SIGNING_KEY`（PKCS8 PEM，或其 base64），`LAUNCH_SIGNING_KID`。
 * 生产私钥只在服务器 KMS/env，轮换换 kid、内核加新公钥。纯签名逻辑在 `./sign-ticket`。
 */

let cachedKey: KeyObject | undefined
function signingKey(): KeyObject {
  if (cachedKey) return cachedKey
  // 本机联调可直接引用工作树外的签发文件，避免将密钥内容复制到项目或子进程环境。
  const file = process.env.NODE_ENV === 'development' && process.env.LAUNCH_SIGNING_KEY_FILE?.trim()
  const raw = file ? readFileSync(file, 'utf8').trim() : process.env.LAUNCH_SIGNING_KEY?.trim()
  if (!raw) throw new ORPCError('SERVICE_UNAVAILABLE', { message: '启动签发未配置', data: { reason: 'launch_unavailable' } })
  const pem = raw.includes('BEGIN') ? raw : Buffer.from(raw, 'base64').toString('utf8')
  cachedKey = createPrivateKey(pem)
  return cachedKey
}

function signingKid(): string {
  return process.env.LAUNCH_SIGNING_KID?.trim() || 'so-dev-2026-11'
}

/** 已验证的产品账号换取内置浏览器的启动票据。 */
export function signLaunchTicket(
  input: ServerInputs['browserLaunch']['ticket']
): { ticket: string; expiresAt: string } {
  return signTicket(signingKey(), signingKid(), input)
}
