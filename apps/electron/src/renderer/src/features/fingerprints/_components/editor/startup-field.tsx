import { useState } from 'react'
import { fingerprintStartupSchema, type FingerprintStartup } from '@solipaw/contracts'
import { Switch } from '@solipaw/ui/components/switch'
import { ListPanel } from './list-panel'
import { PanelSummary } from './settings-panel'
import { useLocale } from '@/i18n/locale-provider'
import { ModeField, Row, useEditorShell } from './fields'

/** 暂存网址和 Firefox 的恢复方式；保存时只写出当前内核和启动方式支持的字段。 */
export type StartupDraft = {
  mode: FingerprintStartup['mode']
  urls: readonly string[]
  firefoxRestoreOnDemand: boolean | undefined
}

const startupModes = [
  { value: 'blank', label: '新标签页' },
  { value: 'restore', label: '继续上次' },
  { value: 'urls', label: '指定网页' },
] as const

export const startupDraftOf = (startup: FingerprintStartup): StartupDraft => ({
  mode: startup.mode,
  urls: startup.mode === 'urls' ? startup.urls : [],
  firefoxRestoreOnDemand: startup.mode === 'restore' ? startup.firefoxRestoreOnDemand : undefined,
})
export function startupOf(draft: StartupDraft, firefox: boolean): FingerprintStartup {
  if (draft.mode === 'urls') return { mode: 'urls', urls: [...draft.urls] }
  if (firefox && draft.mode === 'restore' && draft.firefoxRestoreOnDemand !== undefined)
    return { mode: 'restore', firefoxRestoreOnDemand: draft.firefoxRestoreOnDemand }
  return { mode: draft.mode }
}

/** 每行一个网址；没写协议的按 https:// 补上（多数人只抄域名）。 */
export function splitStartupUrls(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (/^[a-z][a-z0-9+.-]*:/i.test(line) ? line : `https://${line}`))
}

export function StartupField({
  firefox,
  value,
  hint,
  onChange,
}: {
  firefox: boolean
  value: StartupDraft
  hint: string
  onChange: (next: StartupDraft) => void
}) {
  const { t } = useLocale()
  const { disabled } = useEditorShell()
  const [open, setOpen] = useState(false)
  const path = 'startup.urls'
  return (
    <>
      <ModeField
        path="startup"
        hint={hint}
        label="启动时"
        value={value.mode}
        options={startupModes}
        onChange={(mode) => (mode === 'urls' ? setOpen(true) : onChange({ ...value, mode }))}
      >
        {value.mode === 'urls' && (
          <PanelSummary
            action="编辑网页"
            summary={t('已设置 {count} 个网页', { count: value.urls.length })}
            paths={[path]}
            onOpen={() => setOpen(true)}
          />
        )}
        {open && (
          <ListPanel
            title="编辑启动网页"
            label="启动时打开的网址"
            placeholder="https://example.com"
            value={value.urls}
            parse={splitStartupUrls}
            sortable
            check={(urls) => fingerprintStartupSchema.safeParse({ mode: 'urls', urls })}
            onClose={() => setOpen(false)}
            onApply={(urls) => onChange({ ...value, mode: 'urls', urls })}
          />
        )}
      </ModeField>
      {firefox && value.mode === 'restore' && (
        <Row
          htmlFor="fp-restore-on-demand"
          label="按需恢复标签页"
          hint="普通后台标签页可等到选中后再加载。固定标签页仍按 Firefox 的设置恢复。"
        >
          <div className="flex min-h-8 items-center">
            <Switch
              id="fp-restore-on-demand"
              checked={value.firefoxRestoreOnDemand ?? false}
              disabled={disabled}
              onCheckedChange={(checked) =>
                onChange({ ...value, firefoxRestoreOnDemand: checked || undefined })
              }
            />
          </div>
        </Row>
      )}
    </>
  )
}
