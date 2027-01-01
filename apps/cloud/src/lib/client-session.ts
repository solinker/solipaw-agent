import { RequestError } from '@solipaw/contracts'
import { loginReturnPath } from './auth-navigation'

const controller = new AbortController()
export const sessionSignal = () => controller.signal

/** A full document navigation starts a fresh session; concurrent failures share this transition. */
export function expireSession(error = new RequestError('登录已过期，请重新登录。', 401)) {
  if (controller.signal.aborted) return
  controller.abort(error)
  if (typeof window === 'undefined' || window.location.pathname === '/login') return
  const next = loginReturnPath(
    window.location.pathname + window.location.search + window.location.hash
  )
  window.location.replace(`/login?next=${encodeURIComponent(next)}`)
}
