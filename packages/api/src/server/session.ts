import { oc } from '@orpc/contract'
import { deviceIdentitySchema } from '@solipaw/contracts'
import { z } from 'zod'

/** `<uuid>.<32 random bytes base64url>`, generated and stored only by the desktop main process. */
export const deviceCredentialSchema = z
  .string()
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/)

export const loginInputSchema = z.strictObject({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
})

/** Short-lived Payload access JWT. Send as `Authorization: Bearer <accessToken>`. */
export const accessTokenSchema = z.strictObject({
  accessToken: z.string().min(1),
  /** Epoch milliseconds. */
  expiresAt: z.number().int(),
  userId: z.string(),
})

export const deviceSessionSchema = z.strictObject({
  accessToken: z.string().min(1),
  expiresAt: z.number().int(),
  owner: z.string(),
  sessionId: z.string(),
  /** Idle deadline of the device credential, epoch milliseconds. */
  refreshExpiresAt: z.number().int(),
})
export type DeviceSession = z.infer<typeof deviceSessionSchema>

export const sessionUserSchema = z.strictObject({
  id: z.string(),
  email: z.string(),
  name: z.string(),
})

/**
 * Device sessions follow docs/desktop-sessions.md: login returns a short-lived access JWT,
 * `enroll` turns it into a rotating device credential, `refresh` rotates and re-issues the JWT.
 */
export const sessionContract = {
  /** No authentication. `FORBIDDEN` with `data.reason = 'email_unverified'` when the email is not verified. */
  login: oc.input(loginInputSchema).output(accessTokenSchema),
  /** Requires the access JWT from `login` (or Google desktop login). */
  enroll: oc
    .input(z.strictObject({ token: deviceCredentialSchema, device: deviceIdentitySchema }))
    .output(deviceSessionSchema),
  /** No access JWT; the device credential authenticates. Persist `nextToken` before calling. */
  refresh: oc
    .input(
      z.strictObject({
        token: deviceCredentialSchema,
        nextToken: deviceCredentialSchema,
        device: deviceIdentitySchema,
      })
    )
    .output(deviceSessionSchema),
  revoke: oc
    .input(z.strictObject({ token: deviceCredentialSchema }))
    .output(z.strictObject({ revoked: z.literal(true) })),
  me: oc.output(sessionUserSchema),
}
