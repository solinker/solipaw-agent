import { z } from 'zod'

/**
 * Desktop identity sent with every device-session enrollment, renewal and desktop login. Raw hardware IDs never
 * leave the device: `machineHash` is a salted SHA-256 computed by the desktop app, and the server keys both values
 * again before storing them. `machineHash` is absent only where the platform exposes no machine ID.
 */
export const deviceIdentitySchema = z.strictObject({
  installationId: z.uuid(),
  machineHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
})
export type DeviceIdentity = z.infer<typeof deviceIdentitySchema>
