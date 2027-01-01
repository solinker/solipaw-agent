import { z } from 'zod'

/** null 表示不限，0 表示暂停新建。账号可以逐项继承平台值。 */
const limit = z.number().int().nonnegative().max(2147483647).nullable()
const override = z.union([limit, z.literal('inherit')])
export const fingerprintLimitsSchema = z.strictObject({ total: limit, daily: limit })
export const fingerprintOverridesSchema = z.strictObject({ total: override, daily: override })
export type FingerprintLimits = z.infer<typeof fingerprintLimitsSchema>
export type FingerprintOverrides = z.infer<typeof fingerprintOverridesSchema>

const owner = z.number().int().positive().max(2147483647)
export const fingerprintQuotaQuerySchema = z.strictObject({ ownerId: z.coerce.number().pipe(owner).optional() })
const metadata = {
  revision: z.number().int().nonnegative(),
  platformRevision: z.number().int().nonnegative(),
  reason: z.string().trim().min(2).max(200).refine(value => !value.includes('\0')),
}
export const fingerprintQuotaUpdateSchema = z.union([
  z.strictObject({ ...metadata, ownerId: z.null(), limits: fingerprintLimitsSchema }),
  z.strictObject({ ...metadata, ownerId: owner, limits: fingerprintOverridesSchema }),
])
export type FingerprintQuotaView = {
  ownerId: number | null
  revision: number
  platformRevision: number
  platform: FingerprintLimits
  limits: FingerprintOverrides
  effective: FingerprintLimits
  used: { total: number; daily: number } | null
  lastChange: { adminId: number; at: string; reason: string } | null
}
