import { cache } from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { backend, sessionCookie } from './gateway'

export const requireAdmin = cache(async () => {
  const token = (await cookies()).get(sessionCookie)?.value
  if (!token) redirect('/login')
  const response = await backend('/api/admin/payload/admin-users/me', { token })
  if (response.status === 401 || response.status === 403) redirect('/login')
  if (!response.ok) throw new Error('管理身份服务暂时不可用')
  const { user } = await response.json()
  if (user?.collection !== 'admin-users') redirect('/login')
  return { name: String(user.name || user.email || '运营管理员') }
})
