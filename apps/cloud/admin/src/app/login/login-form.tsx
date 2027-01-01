'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { Notice } from '@/components/ops-ui'

export function LoginForm() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const values = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: values.get('email'), password: values.get('password') }) })
      if (!response.ok) {
        setError((await response.json()).error || '登录失败，请重试')
        return
      }
      router.replace('/')
      router.refresh()
    } catch { setError('连接管理服务失败，请重试') }
    finally { setBusy(false) }
  }
  return <form className="space-y-4" onSubmit={submit}>
    <Notice error>{error}</Notice>
    <div className="space-y-2"><Label htmlFor="email">管理员邮箱</Label><Input id="email" name="email" type="email" autoComplete="username" required maxLength={254} /></div>
    <div className="space-y-2"><Label htmlFor="password">密码</Label><Input id="password" name="password" type="password" autoComplete="current-password" required maxLength={128} /></div>
    <Button className="w-full" type="submit" disabled={busy}>{busy ? '登录中…' : '登录运营后台'}</Button>
  </form>
}
