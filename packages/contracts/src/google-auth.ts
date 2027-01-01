import { z } from 'zod'
import { desktopChallengeSchema } from './desktop-login.js'

export const googleAuthStartSchema = z.strictObject({
  /** 桌面端发起时提交 verifier 的 SHA-256；授权完成后会话发给出示 verifier 的设备。 */
  desktopChallenge: desktopChallengeSchema.optional(),
})
export const googleAuthStateSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('idle') }),
  z.strictObject({ status: z.literal('waiting'), expiresAt: z.number() }),
  z.strictObject({ status: z.literal('complete') }),
  z.strictObject({ status: z.literal('error'), message: z.string() }),
])
export type GoogleAuthState = z.infer<typeof googleAuthStateSchema>
