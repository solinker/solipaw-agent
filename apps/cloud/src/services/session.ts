import 'server-only'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getAppPayload } from './app-payload'
import { cache } from 'react'
import type { User } from '../payload-types'
import { isProductUser } from '../access/identity'
import { toProductAuthHeaders } from './auth-realms'

type SessionUser = Pick<User, 'id' | 'email' | 'name'>

// React cache deduplicates layout/page checks within one server render, never across users.
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const requestHeaders = await headers()
  if (!requestHeaders.get('cookie') && !requestHeaders.get('authorization')) return null

  const payload = await getAppPayload()
  const { user } = await payload.auth({ headers: toProductAuthHeaders(requestHeaders) })
  if (!isProductUser(user)) return null

  return { id: user.id, email: user.email, name: user.name }
})

export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  return user
}
