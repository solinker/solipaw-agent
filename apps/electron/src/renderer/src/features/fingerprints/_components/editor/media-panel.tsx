import { useState } from 'react'
import { CameraIcon, MicIcon, MinusIcon, PlusIcon, Volume2Icon } from 'lucide-react'
import { type FingerprintConfig, draftOs, setIn, type FingerprintDraft } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { useLocale } from '@/i18n/locale-provider'
import { fitMediaLabels, MEDIA_MAX } from '../../_lib/fingerprint-media'
import { FieldMessage, ModeField, useEditor } from './fields'
import { PanelSummary, ResetButton, SettingsPanel } from './settings-panel'

const rows = [
  { kind: 'audioinput', label: '麦克风', Icon: MicIcon },
  { kind: 'videoinput', label: '摄像头', Icon: CameraIcon },
  { kind: 'audiooutput', label: '扬声器', Icon: Volume2Icon },
] as const
const devices = (draft: FingerprintDraft) => draft.media as FingerprintConfig['media']
const followHost = (draft: FingerprintDraft) =>
  setIn(setIn(draft, 'media.counts', undefined), 'media.labels', undefined)

function MediaRow({ kind, label, Icon }: (typeof rows)[number]) {
  const { t } = useLocale()
  const { draft, catalog, set, disabled } = useEditor()
  const media = devices(draft)
  const labels = media?.labels?.[kind]
  const count = media?.counts?.[kind] ?? labels?.length
  // 直接输入数量时可能先清空输入框，恢复数量时沿用这次编辑过的名称。
  const [previous, remember] = useState(labels)
  const name = t(label)
  const os = draftOs(draft, catalog.kernel.platform)
  const change = (next: number | undefined) => {
    if (next !== undefined && (!Number.isInteger(next) || next < 0 || next > MEDIA_MAX)) return
    const names = [...(previous ?? [])]
    labels?.forEach((value, index) => {
      names[index] = value
    })
    remember(names)
    set('media.counts.' + kind, next)
    set(
      'media.labels.' + kind,
      next === undefined ? undefined : fitMediaLabels(kind, next, names, os)
    )
  }
  return (
    <section className="space-y-2 border-t pt-4 first:border-0 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-medium">
          <Icon className="size-4" />
          {name}
        </h4>
        <div className="flex items-center gap-1">
          {count !== undefined && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled}
              aria-label={name + ' ' + t('跟随本机')}
              onClick={() => change(undefined)}
            >
              {t('跟随本机')}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={t('减少') + name}
            disabled={disabled || !count}
            onClick={() => change((count ?? 0) - 1)}
          >
            <MinusIcon />
          </Button>
          <Input
            aria-label={name + ' ' + t('数量')}
            type="number"
            min={0}
            max={MEDIA_MAX}
            className="h-8 w-20 text-center tabular-nums [&::-webkit-inner-spin-button]:appearance-none"
            placeholder={t('跟随本机')}
            value={count ?? ''}
            disabled={disabled}
            onChange={(event) =>
              change(event.target.value === '' ? undefined : event.target.valueAsNumber)
            }
          />
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={t('增加') + name}
            disabled={disabled || count === MEDIA_MAX}
            onClick={() => change((count ?? 0) + 1)}
          >
            <PlusIcon />
          </Button>
        </div>
      </div>
      {labels?.map((value, index) => (
        <Input
          maxLength={512}
          key={index}
          aria-label={name + ' ' + (index + 1)}
          value={value}
          disabled={disabled}
          aria-invalid={!value.trim()}
          onChange={(event) =>
            set(
              'media.labels.' + kind,
              labels.map((item, i) => (i === index ? event.target.value : item))
            )
          }
        />
      ))}
      {labels?.some((item) => !item.trim()) && (
        <p className="text-destructive text-xs">{t('请为每台媒体设备提供名称')}</p>
      )}
      <FieldMessage paths={['media.counts.' + kind, 'media.labels.' + kind]} />
    </section>
  )
}

function ResetMedia() {
  const { draft, replace } = useEditor()
  return <ResetButton onClick={() => replace(followHost(draft))} />
}

export function MediaDevicesField() {
  const { t } = useLocale()
  const {
    draft,
    set,
    catalog: { kernel },
  } = useEditor()
  const [open, setOpen] = useState(false)
  if (kernel.engine === 'gecko' && !kernel.supportedFields.includes('media')) return null
  const media = devices(draft)
  const custom = !!(media?.counts || media?.labels)
  const summary = rows
    .map(
      ({ label, kind }) =>
        t(label) + ' ' + (media?.counts?.[kind] ?? media?.labels?.[kind]?.length ?? t('跟随本机'))
    )
    .join(' · ')
  return (
    <ModeField
      path="media"
      label="媒体设备"
      value={custom ? 'custom' : 'native'}
      options={[
        { value: 'native', label: '跟随本机' },
        { value: 'custom', label: '自定义' },
      ]}
      hint={media?.limits ? '切换到自定义名单会移除设备数量上限。' : undefined}
      onChange={(mode) => {
        if (mode === 'custom') setOpen(true)
        else set('media', followHost(draft).media)
      }}
    >
      {custom && (
        <PanelSummary
          summary={summary}
          action="编辑设备"
          paths={['media.counts', 'media.labels']}
          onOpen={() => setOpen(true)}
        />
      )}
      {open && (
        <SettingsPanel
          title="编辑媒体设备"
          onClose={() => setOpen(false)}
          footer={<ResetMedia />}
          valid={(next) =>
            !rows.some(({ kind }) => devices(next)?.labels?.[kind]?.some((name) => !name.trim()))
          }
          onApply={(next) => {
            const value = devices(next)
            set(
              'media',
              value?.counts || value?.labels ? setIn(next, 'media.limits', undefined).media : value
            )
          }}
        >
          {rows.map((row) => (
            <MediaRow key={row.kind} {...row} />
          ))}
          <p className="text-muted-foreground text-xs">
            {t('留空跟随本机，设为 0 表示没有这类设备。')}
          </p>
        </SettingsPanel>
      )}
    </ModeField>
  )
}
