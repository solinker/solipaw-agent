import { Link } from 'react-router-dom'
import type { FingerprintSyncEvent, FingerprintSyncItem } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { useLocale } from '@/i18n/locale-provider'
import { syncGroups, syncHints, syncLabels } from '@/lib/fingerprint-sync'
import { EditorSection, SwitchRow, useEditorShell } from './fields'

import { DetailLink } from './common-fields'
const groupIds = ['sync-sites', 'sync-browser'] as const

const explanations: Record<NonNullable<FingerprintSyncEvent['reason']>, string> = {
  network: '未能完成与云端的数据传输，请稍后重试。',
  conflict: '请在存储空间中选择要保留的版本。',
  busy: '配置正在使用中，请关闭后重试。',
  kernel: '请更新浏览器内核后重试。',
  size: '快照超过 50 MB，请减少同步项或清理数据。',
  invalid: '无法验证同步数据，请检查配置后重试。',
  local: '无法读写本机数据，请检查磁盘空间和权限。',
  unknown: '同步遇到问题，请稍后重试。',
}

export function SyncSection({
  sync,
  onStartup,
  hint,
  activity,
  issueReason,
  retry,
  onChange,
}: {
  onStartup: (() => void) | undefined
  sync: readonly FingerprintSyncItem[]
  hint: string
  activity: 'syncing' | 'retry' | null
  issueReason?: FingerprintSyncEvent['reason'] | undefined
  retry: { onRetry: (() => void) | undefined; disabled: boolean; dirty: boolean; conflict: boolean }
  onChange: (next: readonly FingerprintSyncItem[]) => void
}) {
  const { t } = useLocale()
  const { disabled } = useEditorShell()
  const reason = retry.conflict ? 'conflict' : issueReason
  const hasIssue = retry.conflict || activity === 'retry'
  return (
    <>
      <p className="text-muted-foreground text-xs" role="status">
        {t('已开启 {count} / {total} 项同步', {
          count: sync.length,
          total: syncGroups.reduce((n, g) => n + g.items.length, 0),
        })}
      </p>
      {activity === 'syncing' ? (
        <p role="status" className="text-muted-foreground text-xs">
          {t('正在同步…')}
        </p>
      ) : hasIssue && retry.onRetry ? (
        <div className="bg-muted flex flex-wrap items-center justify-between gap-2 rounded-md p-3 text-xs">
          <div role="status" className="min-w-0 flex-1 basis-48 space-y-1">
            <p className="text-warning font-medium">{t('同步未完成')}</p>
            <p>{t(reason ? explanations[reason] : '同步遇到问题，请稍后重试。')}</p>
            {retry.dirty && !retry.conflict && <p>{t('请先保存或撤销修改，再重试同步。')}</p>}
          </div>
          {retry.conflict ? (
            <Link className="text-primary hover:underline" to="/settings/storage?tab=sync">
              {t('查看同步冲突')}
            </Link>
          ) : null}
          {!retry.conflict && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={retry.disabled || retry.dirty}
              onClick={retry.onRetry}
            >
              {t('重新打开并重试同步')}
            </Button>
          )}
        </div>
      ) : activity === 'retry' ? (
        <p role="status" className="text-warning text-xs">
          {t('同步未完成')}
        </p>
      ) : null}
      {syncGroups.map(({ title, items }, index) => (
        <EditorSection key={title} id={groupIds[index] ?? `sync-${index}`} title={title}>
          {items.map((item) => (
            <SwitchRow
              key={item}
              label={syncLabels[item]}
              hint={
                item === 'session' && hint ? `${t(syncHints.session!)} ${t(hint)}` : syncHints[item]
              }
              disabled={disabled}
              checked={sync.includes(item)}
              onChange={(next) =>
                onChange(next ? [...sync, item] : sync.filter((value) => value !== item))
              }
            />
          ))}
          {onStartup && items.some((item) => item === 'session') && (
            <DetailLink label="前往启动设置" onClick={onStartup} />
          )}
        </EditorSection>
      ))}
    </>
  )
}
