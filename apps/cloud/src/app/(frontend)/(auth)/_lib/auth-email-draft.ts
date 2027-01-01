import { loginReturnPath } from '../../../../lib/auth-navigation'

const AUTH_EMAIL_DRAFT_KEY = 'solipaw:auth-email-draft'

/**
 * 在登录、注册、找回密码页面之间轻量暂存已输入的邮箱，避免切换入口时重复输入。
 * 仅存邮箱（绝不存密码），提交成功后立即清除。
 */
export function readAuthEmailDraft(): string {
  if (typeof window === 'undefined') return ''
  try {
    return window.sessionStorage.getItem(AUTH_EMAIL_DRAFT_KEY) ?? ''
  } catch {
    return ''
  }
}

export function writeAuthEmailDraft(email: string): void {
  if (typeof window === 'undefined') return
  try {
    const trimmed = email.trim()
    if (trimmed) window.sessionStorage.setItem(AUTH_EMAIL_DRAFT_KEY, trimmed)
    else window.sessionStorage.removeItem(AUTH_EMAIL_DRAFT_KEY)
  } catch {
    /* 隐私模式或禁用存储时静默降级 */
  }
}

export function clearAuthEmailDraft(): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.removeItem(AUTH_EMAIL_DRAFT_KEY)
  } catch {
    /* 忽略存储异常 */
  }
}

/** 构造带安全 next 参数的认证路由链接，切换登录/注册/验证页时不丢失回跳目标。 */
export function authRouteWithNext(
  pathname: '/login' | '/register' | '/forgot-password' | '/check-email',
  next?: string
): string {
  if (!next || loginReturnPath(next) !== next) return pathname
  const params = new URLSearchParams({ next })
  return `${pathname}?${params.toString()}`
}

/** 与浏览器 type="email" 一致的轻量邮箱格式校验，用于统一多语言错误提示。 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function validateAuthEmail(raw: string): string | null {
  const email = raw.trim()
  if (!email) return '请输入邮箱地址'
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) return '请输入有效的邮箱地址'
  return null
}
