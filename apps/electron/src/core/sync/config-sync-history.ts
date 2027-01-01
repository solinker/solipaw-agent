import { fingerprintSyncEventSchema, type FingerprintSyncEvent } from '@solipaw/contracts'
import type { KeyValueRepository } from '../storage/repositories'

const prefix = 'config-sync-history:'
const limit = 20
export type SyncIssue = NonNullable<FingerprintSyncEvent['reason']>

/** 只保留按配置隔离的本机诊断信息。读写记录失败不能让同步失败或触发重复上传。 */
export class ConfigSyncHistory {
  constructor(private readonly values: Pick<KeyValueRepository, 'get' | 'set' | 'remove'>) {}

  list(id: string): FingerprintSyncEvent[] {
    try {
      const rows = this.values.get<unknown>(prefix + id)
      if (!Array.isArray(rows)) return []
      // 逐条验证，历史中已废弃的事件不应遮住其他诊断。
      return rows.slice(0, limit).flatMap(row => {
        const event = fingerprintSyncEventSchema.safeParse(row)
        return event.success ? [event.data] : []
      })
    } catch {
      return []
    }
  }

  success(id: string, kind: Extract<FingerprintSyncEvent, { reason: null }>['kind']) {
    this.append(id, { at: Date.now(), kind, reason: null })
  }

  issue(id: string, kind: 'pending' | 'failed', reason: SyncIssue) {
    this.append(id, { at: Date.now(), kind, reason })
  }

  private append(id: string, event: FingerprintSyncEvent) {
    const previous = this.list(id)
    // 仅在异常解除时记录“已检查”，不让无变更的启动淹没实际传输。
    if (event.kind === 'checked' && !previous[0]?.reason) return
    // 本机确认删除和下次启动淘汰旧待传包可能对应同一次清理。
    if (event.kind === 'cleared' && previous[0]?.kind === 'cleared') return
    try {
      this.values.set(prefix + id, [event, ...previous.slice(0, limit - 1)])
    } catch {
      // 本机存储可能已满。
    }
  }

  remove(id: string) {
    try {
      this.values.remove(prefix + id)
    } catch {
      // 配置已删除，历史清理失败不应要求用户再次删除配置。
    }
  }
}
