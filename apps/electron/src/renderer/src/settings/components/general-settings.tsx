import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@solipaw/ui/components/select'
import { useLocale } from '@/i18n/locale-provider'
import { SettingsRow } from './settings-row'

export function GeneralSettings() {
  const { preference, setLocalePreference, t } = useLocale()
  return (
    <div className="space-y-6">
      <SettingsRow id="interface-language" label={t('界面语言')} description={t('跟随浏览器语言，或为当前设备选择固定语言。')}>
        <Select
          value={preference}
          items={[
            { value: 'auto', label: t('跟随浏览器') },
            { value: 'zh-CN', label: '简体中文' },
            { value: 'en-US', label: 'English' },
          ]}
          onValueChange={(value) => {
            if (value === 'auto' || value === 'zh-CN' || value === 'en-US')
              setLocalePreference(value)
          }}
        >
          <SelectTrigger
            id="interface-language"
            aria-describedby="interface-language-description"
            className="w-full sm:w-48"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t('跟随浏览器')}</SelectItem>
            <SelectItem value="zh-CN">简体中文</SelectItem>
            <SelectItem value="en-US">English</SelectItem>
          </SelectContent>
        </Select>
      </SettingsRow>
    </div>
  )
}
