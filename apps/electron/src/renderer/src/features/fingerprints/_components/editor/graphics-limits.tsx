import { useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@solipaw/ui/components/tabs'
import { PanelSummary, ResetButton, SettingsPanel } from './settings-panel'
import { GraphicsReference } from './graphics-reference'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@solipaw/ui/components/select'
import { useLocale } from '@/i18n/locale-provider'
import { getIn, measuredGraphics, selectedGpu, webgpuMode, setIn, normalizeDraft } from '@solipaw/contracts'
import { NumberField, OptionField, Row, useEditor } from './fields'

const limitsPath = 'graphics.surfaces.webgpu.limits'

const tierPaths = [
  'graphics.webgl.max_texture_size',
  'graphics.webgl.max_vertex_attribs_webgl1',
  'graphics.webgpu.max_texture_dimension_2d',
] as const
const paths = [...tierPaths, limitsPath]
const firefoxLimit = limitsPath + '.maxStorageBuffersPerShaderStage'

function ResetGraphics({ firefox }: { firefox: boolean }) {
  const { draft, replace } = useEditor()
  return (
    <ResetButton
      onClick={() =>
        replace(
          (firefox ? [firefoxLimit] : paths).reduce(
            (current, path) =>
              getIn(current, path) === undefined ? current : setIn(current, path, undefined),
            draft
          )
        )
      }
    />
  )
}

export function GraphicsLimits({ firefox = false }: { firefox?: boolean }) {
  const { t } = useLocale()
  const { draft, catalog, set } = useEditor()
  const [open, setOpen] = useState(false)
  const active = firefox
    ? Number(getIn(draft, firefoxLimit) !== undefined)
    : Object.keys(getIn(draft, limitsPath) ?? {}).length +
      tierPaths.filter((path) => getIn(draft, path) !== undefined).length
  if (!firefox && !catalog.kernel.graphicsCaps && !active) return null
  return (
    <Row label="图形能力">
      <PanelSummary
        action="高级设置"
        paths={firefox ? [firefoxLimit] : paths}
        onOpen={() => setOpen(true)}
        summary={active ? t('已自定义 {count} 项', { count: active }) : t('使用默认设置')}
      />
      {open && (
        <SettingsPanel
          title="图形能力设置"
          onClose={() => setOpen(false)}
          footer={<ResetGraphics firefox={firefox} />}
          valid={(next) => {
            if (firefox) {
              const value = getIn(next, firefoxLimit) as number | undefined
              return (
                value === undefined ||
                (Number.isInteger(value) && value >= 8 && value <= 2147483647)
              )
            }
            const limits = getIn(next, limitsPath) as Record<string, number> | undefined
            return Object.values(limits ?? {}).every(
              (value) => Number.isInteger(value) && value >= 1 && value <= 2 ** 53
            )
          }}
          onApply={(next) => set('graphics', normalizeDraft(next).graphics)}
        >
          {firefox ? (
            <NumberField
              path={firefoxLimit}
              label="每阶段存储缓冲区上限"
              min={8}
              max={2147483647}
              hint="留空跟随设备，最小为 8。超过实际能力时无法获取适配器。"
            />
          ) : (
            <ChromiumLimits />
          )}
        </SettingsPanel>
      )}
    </Row>
  )
}

function ChromiumLimits() {
  const { t } = useLocale()
  const { draft, catalog, disabled, errors } = useEditor()
  const [picked, pick] = useState('')
  const caps = catalog.kernel.graphicsCaps
  const limits = (getIn(draft, limitsPath) ?? {}) as Record<string, number>
  const saved = Object.keys(limits)
  const enabled = webgpuMode(draft) !== 'disabled'
  const gpu = selectedGpu(catalog, draft)
  const sample = measuredGraphics(catalog, gpu?.webgl.renderer)
  const tiers = [
    [tierPaths[0], 'WebGL 纹理尺寸', caps?.textures],
    [tierPaths[1], 'WebGL 1 顶点属性数', caps?.attributes],
    [tierPaths[2], 'WebGPU 二维纹理尺寸', caps?.dimensions],
  ] as const
  const available = enabled ? (caps?.limits.filter((name) => !saved.includes(name)) ?? []) : []
  const gpuError = Object.keys(errors).some(
    (path) => path.startsWith(limitsPath) || path === tierPaths[2]
  )
  const hasGpu =
    saved.length > 0 ||
    getIn(draft, tierPaths[2]) !== undefined ||
    (enabled && !!(available.length || caps?.dimensions.length))
  const tier = ([path, label, values]: (typeof tiers)[number]) => {
    if (getIn(draft, path) === undefined && !values?.length) return null
    return (
      <OptionField
        key={path}
        path={path}
        label={label}
        options={(values ?? []).map((value) => ({ value, label: String(value) }))}
      />
    )
  }
  return (
    <>
      <p className="text-muted-foreground text-xs">
        {t(
          '留空使用本机能力。上限只能调低，超过本机能力时 WebGPU 可能不可用。切换显卡会保留手动上限。'
        )}
      </p>
      <Tabs defaultValue={gpuError && hasGpu ? 'gpu' : 'gl'} className="gap-4">
        <TabsList className="w-full">
          <TabsTrigger value="gl">WebGL</TabsTrigger>
          <TabsTrigger value="gpu" disabled={!hasGpu}>
            WebGPU
          </TabsTrigger>
        </TabsList>
        <TabsContent value="gl" className="space-y-3">
          {tiers.slice(0, 2).map(tier)}
          <GraphicsReference />
        </TabsContent>
        <TabsContent value="gpu" className="space-y-3">
          {tier(tiers[2])}
          {sample && enabled && (
            <p className="text-muted-foreground text-xs">
              {t('同版本同型号实测参考')} · {sample.version} · {t('子组范围')}{' '}
              {sample.subgroup.join('–')}
            </p>
          )}
          {available.length > 0 && (
            <Row label="添加 WebGPU 上限">
              <Select
                value={available.includes(picked) ? picked : null}
                onValueChange={(key) => pick(key ?? '')}
                disabled={disabled}
              >
                <SelectTrigger className="w-full" aria-label={t('添加 WebGPU 上限')}>
                  <SelectValue placeholder={t('选择限制项')} />
                </SelectTrigger>
                <SelectContent>
                  {available.map((key) => (
                    <SelectItem key={key} value={key}>
                      {key}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Row>
          )}
          {(available.includes(picked) ? [...saved, picked] : saved).map((key) => {
            const measured = sample?.limits[key as keyof typeof sample.limits]
            const value = limits[key]
            const hint =
              value !== undefined && (!Number.isInteger(value) || value < 1 || value > 2 ** 53)
                ? t('请输入 1 至 9007199254740992 之间的整数。')
                : !caps?.limits.includes(key)
                  ? t('当前内核不支持此项，请清空。')
                  : measured === undefined
                    ? undefined
                    : [
                        t('同型号实测'),
                        measured,
                        ...(limits[key]! > measured ? [t('超过参考值')] : []),
                      ].join(' · ')
            return (
              <NumberField
                key={key}
                path={limitsPath + '.' + key}
                label={key}
                min={1}
                max={2 ** 53}
                hint={hint}
              />
            )
          })}
        </TabsContent>
      </Tabs>
    </>
  )
}
