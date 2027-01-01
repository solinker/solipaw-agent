import { desktopUpdateAction, type UpdateState } from '@solipaw/api/desktop/bridge'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@solipaw/ui/components/card'
import { useLocale } from '@/i18n/locale-provider'
import { useCoreQuery, useDesktop } from '@/providers/desktop-provider'
import { QueryView } from '@/components/page-layout'
import { SettingsPageHeader } from './settings-page-header'

function updateText(state: UpdateState, t: (source: string, values?: Record<string, string | number>) => string) {
  switch (state.status) {
    case 'current': return t('已是最新版本')
    case 'verifying':
    case 'installing': return t(desktopUpdateAction(state).label)
    case 'checking': return t('正在检查更新…')
    case 'downloading': return t('正在下载更新 {percent}%', { percent: Math.round(state.percent ?? 0) })
    case 'downloaded': return t('新版本已下载，可以安装')
    case 'available': return t('新版本 {version} 可以更新', { version: state.release?.version ?? '' })
    case 'error': return state.message ? t('检查更新失败：{message}', { message: state.message }) : t('检查更新失败')
    default: return t('已是当前版本或尚未检查')
  }
}

export function LocalSettings() {
  const { t } = useLocale()
  const { bridge, shell } = useDesktop()
  const info = useCoreQuery((core) => core.system.info())
  const header = <SettingsPageHeader title={t('关于')} description={t('查看客户端版本、更新和本机数据。')} />
  const action = desktopUpdateAction(shell.update)
  return (
    <section className="space-y-5" aria-labelledby="settings-heading">
      {header}
      <Card>
        <CardHeader>
          <CardTitle>{t('版本与更新')}</CardTitle>
          <CardDescription>{bridge.productAboutName} {shell.version} · {shell.platform} · {shell.arch}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-muted-foreground text-sm">{updateText(shell.update, t)}</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={action.busy} onClick={() => void bridge.shell.execute(action.command)}>
              {t(action.label)}
            </Button>
            <Button variant="outline" onClick={() => void bridge.shell.execute('open-logs')}>{t('打开日志文件夹')}</Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('本机数据')}</CardTitle>
          <CardDescription>{t('本地工作空间的数据保存在这台电脑上。云端配置按所选项目同步。')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <QueryView query={info}>
            {(data) => (
              <div className="flex flex-wrap items-center gap-2">
                <span>{t('本地库版本 {version}', { version: data.databaseVersion })}</span>
                {data.secretsAvailable
                  ? <Badge variant="secondary">{t('系统加密可用')}</Badge>
                  : <Badge variant="destructive">{t('系统加密不可用，无法保存凭据')}</Badge>}
              </div>
            )}
          </QueryView>
        </CardContent>
      </Card>
    </section>
  )
}
