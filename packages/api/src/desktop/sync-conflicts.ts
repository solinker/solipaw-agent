import { oc } from '@orpc/contract'
import { z } from 'zod'
import { idSchema } from '../server/common.js'

const conflictResolution = z.enum(['local', 'cloud'])
export const syncConflictSchema = z.strictObject({
  id: idSchema, revision: z.int().nonnegative(), updatedAt: z.int().nonnegative(),
  choice: conflictResolution.nullable(),
})
export type SyncConflict = z.infer<typeof syncConflictSchema>

export const syncConflictsContract = {
  conflicts: oc.output(z.array(syncConflictSchema.extend({ name: z.string() }))),
  resolve: oc.input(syncConflictSchema.pick({ id: true, revision: true }).extend({ choice: conflictResolution })).output(z.void()),
}
