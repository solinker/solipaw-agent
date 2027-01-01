import { useMemo, useState } from 'react'
import { CheckIcon, MonitorIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import {
  type FingerprintCatalog,
  type FingerprintOs,
  desktopOs,
  draftOs,
  getIn,
  normalizeDraft,
  setIn,
  withGpu,
  type FingerprintDraft,
} from '@solipaw/contracts'
import { FingerprintPresetPicker } from '../fingerprint-preset-picker'
import { useLocale } from '@/i18n/locale-provider'
import { deviceChoices } from '../../_lib/moltskin'
import { useEditor } from './fields'
import { SettingsPanel } from './settings-panel'

type Variant = { description: string; apply(draft: FingerprintDraft): FingerprintDraft }
type Choice = { label: string; variants: Variant[] }

function availableDevices(catalog: FingerprintCatalog, os: FingerprintOs): Choice[] {
  const source = catalog.moltskin
  if (!source || catalog.kernel.engine === 'gecko') return []
  const desktop = desktopOs(os)
  // 手机只替换 WebGL 标签，机型、屏幕及 WebGPU 策略保持原值。
  return desktop
    ? deviceChoices(catalog, os).flatMap(({ device, variants }) =>
        variants.length
          ? [
              {
                // 目录标题中的内存范围是整机参考值，下面单独显示当前能配置的值。
                label: [device.label.replace(/ \(.*\)$/, ''), device.gpu]
                  .filter(Boolean)
                  .join(' · '),
                variants,
              },
            ]
          : []
      )
    : source.devices
        .filter((device) => device.platform === os)
        .flatMap((device) => {
          const row = source.gpus.find((item) => item.name === device.gpu)
          const model = catalog.gpus.find(
            (item) =>
              item.platform === os &&
              item.status === 'active' &&
              item.webgl.vendor === row?.vendor &&
              item.webgl.renderer === row?.renderer
          )
          return model
            ? [
                {
                  label: device.label,
                  variants: [
                    {
                      description: model.name,
                      apply(current: FingerprintDraft) {
                        const path = 'graphics.surfaces.webgpu'
                        return normalizeDraft(
                          setIn(withGpu(current, catalog, model.id), path, getIn(current, path))
                        )
                      },
                    },
                  ],
                },
              ]
            : []
        })
}

export function DevicePicker() {
  const { t } = useLocale()
  const { catalog, draft, disabled, changeDevice } = useEditor()
  const [open, setOpen] = useState(false)
  const [selected, select] = useState<Variant>()
  const os = draftOs(draft, catalog.kernel.platform)
  const desktop = desktopOs(os)
  const options = useMemo(() => availableDevices(catalog, os), [catalog, os])
  if (!options.length) return null
  const title = desktop ? '选择设备' : '选择显卡'
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <MonitorIcon />
        {t(title)}
      </Button>
      {open && (
        <SettingsPanel
          title={title}
          onClose={() => {
            setOpen(false)
            select(undefined)
          }}
          changed={!!selected}
          valid={() => !!selected}
          onApply={() => {
            if (selected) changeDevice(selected.apply(draft))
          }}
        >
          <p className="text-muted-foreground text-xs">
            {t(
              desktop
                ? '应用所选设备的 CPU、内存、屏幕和可用显卡，保留网络设置。'
                : '手机保留当前机型与屏幕，只应用 WebGL 标签。iPhone 使用机型自带的 Apple GPU。'
            )}
          </p>
          <div className="grid min-w-0 gap-1">
            {options.map(({ label, variants }) => {
              const active = selected && variants.includes(selected)
              return (
                <div key={label} className="min-w-0 space-y-1">
                  <Button
                    type="button"
                    variant="ghost"
                    className="aria-pressed:bg-muted h-auto w-full min-w-0 justify-between py-2 text-left whitespace-normal"
                    aria-pressed={!!active}
                    onClick={() => {
                      if (!active) select(variants[0])
                    }}
                  >
                    <span className="grid min-w-0 gap-1">
                      {label}
                      {(!active || variants.length === 1) && (
                        <span className="text-muted-foreground text-xs font-normal tabular-nums">
                          {variants[0]!.description}
                        </span>
                      )}
                    </span>
                    {active && <CheckIcon />}
                  </Button>
                  {active && variants.length > 1 && (
                    <FingerprintPresetPicker
                      label={t('硬件组合')}
                      disabled={disabled}
                      value={String(variants.indexOf(selected))}
                      options={variants.map(({ description }, i) => ({
                        label: description,
                        value: String(i),
                      }))}
                      onChange={(index) => select(variants[Number(index)])}
                    />
                  )}
                </div>
              )
            })}
          </div>
        </SettingsPanel>
      )}
    </>
  )
}
