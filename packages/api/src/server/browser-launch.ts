import { oc } from '@orpc/contract'
import { z } from 'zod'
import { timestampSchema } from './common.js'

/**
 * 启动校验（Launch Attestation）：桌面核心在启动内置浏览器前，用本机 `hostId` 与配置的
 * `payloadSha256` 换一张服务器私钥签发的启动票据（compact JWS）。内核验票后才渲染，
 * 避免内核被抽取后单独使用。契约见 solibrowser `docs/launch-attestation.md` §15。
 */
export const browserLaunchContract = {
  /** 需登录（Bearer JWT）。返回 compact JWS 及到期时间。 */
  ticket: oc
    .input(
      z.strictObject({
        profileId: z.string().min(1).max(200),
        /** machineHash 的十六进制，算不出时为空串（host 绑定退化为只认签名）。 */
        hostId: z.union([z.string().regex(/^[0-9a-f]{64}$/), z.literal('')]),
        payloadSha256: z.string().regex(/^[0-9a-f]{64}$/),
      })
    )
    .output(z.strictObject({ ticket: z.string().min(1).max(8192), expiresAt: timestampSchema })),
}

// v2 uses a one-use, 60-second credential. Only the kernel reserves a slot.
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const uuid = z.uuidv4().refine(value => value === value.toLowerCase())
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
export const browserKeyRequest = z.strictObject({
  hostId: sha256,
  profileId: z.string().regex(/^[a-zA-Z0-9._-]{1,200}$/),
  payloadSha256: sha256,
})
export const browserKeyResponse = z.strictObject({
  key: token,
  devPublicKey: sha256.optional(), // raw Ed25519 public key, loopback development only
})
export const browserLeaseRequest = z.strictObject({
  hostId: sha256,
  instanceId: uuid,
  version: z.string().regex(/^\d{1,4}(?:\.\d{1,8}){3}$/),
  payloadSha256: sha256,
  nonce: uuid,
})
export const browserLeaseGrant = browserLeaseRequest.extend({
  action: z.enum(['acquire', 'renew']),
  credentialHash: sha256,
  keyId: uuid,
  leaseToken: token,
  iat: z.int().nonnegative(),
  exp: z.int().positive(),
})
export const browserLeaseResponse = z.strictObject({
  grant: z.string().max(4096).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/),
})
export type BrowserKeyRequest = z.infer<typeof browserKeyRequest>
export type BrowserLeaseRequest = z.infer<typeof browserLeaseRequest>
export type BrowserLeaseGrant = z.infer<typeof browserLeaseGrant>
