import { type Access, type PayloadRequest } from 'payload'
import type { User } from '../payload-types'

export function relationID(value: unknown): string | number | undefined {
  if (typeof value === 'string' || typeof value === 'number') return value
  if (value && typeof value === 'object' && 'id' in value) return relationID(value.id)
  return undefined
}

export const isPlatformAdmin = (req: Pick<PayloadRequest, 'user'>): boolean =>
  req.user?.collection === 'admin-users'

/** Collection identity is part of the principal; numeric IDs can overlap across collections. */
export const isProductUser = (user: PayloadRequest['user']): user is User & { collection: 'users' } =>
  user?.collection === 'users' && user.emailVerified === true

export const platformAdmin: Access = ({ req }) => isPlatformAdmin(req)
export const deny: Access = () => false
