import type { NotificationResult } from '@solipaw/api/desktop/bridge'

export const notificationSettings: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
  win32: 'ms-settings:notifications',
}

interface NativeNotification {
  once(event: 'show' | 'failed' | 'click', listener: () => void): void
  off(event: 'show' | 'failed' | 'click', listener: () => void): void
  show(): void
}

// 系统服务可能没有回执，尤其是首次询问通知权限时。超时只表示无法确认，不重发。
const RECEIPT_TIMEOUT_MS = 15_000

function present(notification: NativeNotification, onClick: () => void): Promise<NotificationResult> {
  return new Promise((resolve) => {
    const finish = (result: NotificationResult) => {
      clearTimeout(timer)
      notification.off('show', submitted)
      notification.off('failed', failed)
      if (result === 'failed') notification.off('click', onClick)
      resolve(result)
    }
    const submitted = () => finish('submitted')
    const failed = () => finish('failed')
    const timer = setTimeout(() => finish('unconfirmed'), RECEIPT_TIMEOUT_MS)
    notification.once('click', onClick)
    notification.once('show', submitted)
    notification.once('failed', failed)
    try {
      notification.show()
    } catch {
      failed()
    }
  })
}

/** 系统通知和设置页的测试共用限流。保留最近的通知对象，避免系统还没投递就被回收。 */
export function createNotifier(options: {
  supported(): boolean
  create(title: string, body: string): NativeNotification
  openWindow(): void
  now?: () => number
  limitPerMinute?: number
}) {
  const sent: { time: number; notification: NativeNotification }[] = []
  const limit = options.limitPerMinute ?? 10
  return async (title: string, body: string): Promise<NotificationResult> => {
    try {
      if (!options.supported()) return 'unsupported'
      const now = options.now?.() ?? Date.now()
      while (sent.length && now - sent[0]!.time >= 60_000) sent.shift()
      if (sent.length >= limit) return 'rate-limited'
      const notification = options.create(title.slice(0, 80), body.slice(0, 400))
      sent.push({ time: now, notification })
      return await present(notification, options.openWindow)
    } catch {
      return 'failed'
    }
  }
}
