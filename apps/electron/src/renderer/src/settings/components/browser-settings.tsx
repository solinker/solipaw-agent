import { Tabs, TabsContent, TabsList, TabsTrigger } from '@solipaw/ui/components/tabs'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAccount } from '@/providers/account-provider'
import { useLocale } from '@/i18n/locale-provider'
import { BrowserSyncDefaults } from './browser-sync-defaults'
import { KernelPanel } from './browser-kernels'
import { SettingsPageHeader } from './settings-page-header'

const tabs = ['kernels', 'sync'] as const

/** 当前页签由地址参数 tab 决定（默认内置内核），从对话、任务跳过来时直接落到对应页签。 */
export function BrowserSettings() {
  const { t } = useLocale()
  const navigate = useNavigate()
  const { location } = useAccount()
  const cloud = location === 'cloud'
  const requested = useSearchParams()[0].get('tab')
  const tab = (cloud && tabs.find((item) => item === requested)) || 'kernels'
  const header = <SettingsPageHeader title={t('浏览器')} description={t(cloud ? '管理内置内核与配置同步默认值。' : '管理这台电脑上的浏览器内核。')} />
  return (
    <section className="space-y-5" aria-labelledby="settings-heading">
      {header}
      <Tabs
        value={tab}
        onValueChange={(value) => {
          const next = tabs.find((item) => item === value)
          if (next) navigate('/settings/browsers?tab=' + next, { replace: true })
        }}
        className="gap-4">
        <TabsList className="max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto *:h-6.5 *:flex-none *:after:hidden">
          <TabsTrigger value="kernels">{t('内置内核')}</TabsTrigger>
          {cloud && <TabsTrigger value="sync">{t('同步默认值')}</TabsTrigger>}
        </TabsList>
        {cloud && <TabsContent value="sync"><BrowserSyncDefaults /></TabsContent>}
        <TabsContent value="kernels">
          <KernelPanel />
        </TabsContent>
      </Tabs>
    </section>
  )
}
