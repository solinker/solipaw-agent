import { z } from 'zod'

const owner = z.number().int().positive().max(2147483647)
const state = {
  ownerId: owner,
  revision: z.number().int().nonnegative(),
  maxConcurrency: z.number().int().min(1).max(10000),
  revoked: z.boolean(),
}
export const browserLicenseQuery = z.strictObject({ ownerId: z.coerce.number().pipe(owner) })
export const browserLicenseChange = z.strictObject({
  ...state, reason: z.string().trim().min(2).max(200).refine(value => !value.includes('\0')),
})
export const browserLicenseView = z.strictObject({
  ...state,
  active: z.number().int().nonnegative(),
  devices: z.number().int().nonnegative(),
})
export type BrowserLicenseView = z.infer<typeof browserLicenseView>
