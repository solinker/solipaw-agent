import { createHash } from 'node:crypto'
import type { CoreServices } from '../router/base'

/** Keep the namespace of existing drafts. The caller cannot choose the owner of a local record. */
export async function modelScope(context: CoreServices) {
  return scopeOf(await context.workspace.owner())
}

export function scopeOf(owner: string) {
  return createHash('sha256').update(owner).digest('hex')
}
