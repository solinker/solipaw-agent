import { useState } from 'react'
import {
  fingerprintGpuSampleFor,
  fingerprintMemoryOptions,
  fingerprintScaleFactors,
  type FingerprintGpu,
  type FingerprintKernel,
  compareScreenSize,
  fieldId,
  getIn,
  setIn,
  physicalSize,
  presetKey,
  resolutionOptions,
  sameDraft,
  selectedGpu,
  webgpuMode,
  withGpu,
  withResolution,
  withWebgpu,
  type ScreenPreset,
  type WebgpuMode,
  chipFit,
  chipOf,
  coreOptions,
  hardwareSpec,
  withChipHardware,
  deviceFonts,
  desktopOs,
  deviceOs,
  draftOs,
  gpusFor,
  osSupport,
} from '@solipaw/contracts'
import { InfoIcon, ShuffleIcon, XIcon } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@solipaw/ui/components/tooltip'
import { toast } from '@solipaw/ui/components/toast'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@solipaw/ui/components/select'
import { Switch } from '@solipaw/ui/components/switch'
import { useLocale } from '@/i18n/locale-provider'
import { MediaDevicesField } from './media-panel'
import { packageFonts } from '../../_lib/moltskin'
import { DevicePicker } from './device-picker'
import { PanelSummary, SettingsPanel } from './settings-panel'
import { GraphicsLimits } from './graphics-limits'
import { FirefoxGraphics } from './firefox-graphics'
import { FontChecklist } from './font-checklist'
import { GpuPicker } from './gpu-picker'
import {
  EditorSection,
  FieldMessage,
  ModeField,
  nativeModes,
  NumberField,
  OptionField,
  Row,
  useEditor,
} from './fields'

const NATIVE = 'native'
const PRESET = 'preset'
const DEVICE = 'device'
const CUSTOM = 'custom'
const resolutionModes = [
  { value: NATIVE, label: '真实' },
  { value: PRESET, label: '预定义' },
  { value: CUSTOM, label: '自定义' },
] as const
const fontModes = [
  { value: NATIVE, label: '真实' },
  { value: DEVICE, label: '默认' },
  { value: CUSTOM, label: '自定义' },
] as const

function ResolutionLabel({ preset }: { preset: ScreenPreset }) {
  const { t } = useLocale()
  // 统一按 1:160 绘制，最大的 5120×2880 预设占 32×18 像素。
  const previewScale = preset.scale / 160
  return (
    <span className="@container flex-1 tabular-nums">
      <span className="grid grid-cols-[1fr_auto] items-center gap-x-2 @min-[18rem]:grid-cols-[1fr_auto_1.4fr] @min-[21rem]:grid-cols-[1.2fr_auto_1fr]">
        <span className="flex items-center gap-2 font-medium">
          <span aria-hidden className="hidden w-8 place-items-center @min-[21rem]:grid">
            <span
              className="border-muted-foreground/70 bg-muted-foreground/10 rounded-[2px] border"
              style={{ width: preset.width * previewScale, height: preset.height * previewScale }}
            />
          </span>
          {physicalSize(preset)}
        </span>
        <span className="bg-muted rounded px-1.5 text-xs leading-5">{preset.scale * 100}%</span>
        <span className="text-muted-foreground col-span-2 text-xs @min-[18rem]:col-span-1 @min-[18rem]:text-right">
          {preset.scale === 1 ? t('原始大小') : t('显示为 {size}', { size: `${preset.width}×${preset.height}` })}
        </span>
      </span>
    </span>
  )
}

function ResolutionField({ onRestore }: { onRestore: (() => void) | undefined }) {
  const { t } = useLocale()
  const { draft, replace, catalog, errors, disabled } = useEditor()
  // 屏幕按声称的系统给：Mac 只有 100% 和 200%，可用区留出菜单栏和 Dock；Windows 有 125%、150%，留出任务栏。
  const os = draftOs(draft, catalog.kernel.platform)
  const platform = deviceOs(catalog, os)
  const deviceScaleFactors = fingerprintScaleFactors(catalog.kernel.deviceScaleFactors, os)
  const [showAll, setShowAll] = useState(false)
  const presets = resolutionOptions(platform, deviceScaleFactors)
  const width = getIn(draft, 'display.width') as number | undefined
  const height = getIn(draft, 'display.height') as number | undefined
  const scale = (getIn(draft, 'display.device_scale_factor') as number | undefined) ?? 1
  const current = presets.find(
    (preset) => preset.width === width && preset.height === height && preset.scale === scale
  )
  // 收起列表不改变已选的配置，也不把它切到自定义模式。
  const visiblePresets = presets
    .filter((item) => showAll || !item.extended || item === current)
    .sort(compareScreenSize)
  const [typing, setTyping] = useState(false)
  const mode = typing ? CUSTOM : current ? PRESET : width || height ? CUSTOM : NATIVE
  const apply = (nextWidth?: number, nextHeight?: number, nextScale = scale) =>
    replace(withResolution(draft, platform, nextWidth, nextHeight, nextWidth || nextHeight ? nextScale : undefined))
  const choose = (next: string) => {
    setTyping(next === CUSTOM)
    if (next === NATIVE) apply()
    else if (next === PRESET) {
      const preset = current ?? presets[0]
      if (preset) apply(preset.width, preset.height, preset.scale)
    }
  }
  return (
    <ModeField
      label="分辨率"
      value={mode}
      options={resolutionModes}
      onChange={choose}
      inline={mode === PRESET && presets.some((item) => item.extended) && (
        <Label className="text-muted-foreground ml-auto text-xs">
          {t('显示全部分辨率')}
          <Switch size="sm" disabled={disabled} checked={showAll} onCheckedChange={setShowAll} />
        </Label>
      )}
    >
      {mode === PRESET && (
        <Select
          value={current ? presetKey(current) : ''}
          disabled={disabled}
          onValueChange={(next) => {
            const preset = presets.find((item) => presetKey(item) === next)
            if (preset) apply(preset.width, preset.height, preset.scale)
          }}
        >
          <SelectTrigger aria-label={t('预定义分辨率')} className="min-h-8 w-full py-1 data-[size=default]:h-auto">
            <SelectValue>{current && <ResolutionLabel preset={current} />}</SelectValue>
          </SelectTrigger>
          {/* 选项增减时重建弹层，避免 Select 沿用上次的选项索引恢复初始值。 */}
          <SelectContent key={visiblePresets.map(presetKey).join(',')} className="p-1">
            {visiblePresets.map((item) => (
              <SelectItem
                key={presetKey(item)}
                value={presetKey(item)}
                className="py-1.5 data-selected:bg-muted/60"
              >
                <ResolutionLabel preset={item} />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {mode === CUSTOM && (
        <div className="grid grid-cols-[1fr_auto_1fr_6.5rem] items-center gap-1.5">
          <Input
            id={fieldId('display.width')}
            aria-label={t('屏幕宽度')}
            aria-invalid={Boolean(errors['display.width'])}
            type="number"
            min={320}
            max={16384}
            placeholder="320~16384"
            value={width ?? ''}
            disabled={disabled}
            onChange={(event) => apply(Number(event.target.value) || undefined, height)}
          />
          <XIcon aria-hidden className="text-muted-foreground size-3.5" />
          <Input
            id={fieldId('display.height')}
            aria-label={t('屏幕高度')}
            aria-invalid={Boolean(errors['display.height'])}
            type="number"
            min={200}
            max={16384}
            placeholder="200~16384"
            value={height ?? ''}
            disabled={disabled}
            onChange={(event) => apply(width, Number(event.target.value) || undefined)}
          />
          <Select
            value={String(scale)}
            disabled={disabled}
            onValueChange={(next) => apply(width, height, Number(next))}
          >
            <SelectTrigger aria-label={t('缩放比')} className="w-full">
              <SelectValue>{`${scale * 100}%`}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {deviceScaleFactors.map((item) => (
                <SelectItem key={item} value={String(item)}>
                  {`${item * 100}%`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {mode === CUSTOM && width && height && (
        <p className="text-muted-foreground text-xs">
          {t('物理分辨率约 {size}', { size: physicalSize({ width, height, scale }) })}
        </p>
      )}
      {onRestore && (
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
          {t('换一台设备时会重新选择分辨率')}
          <Button
            type="button"
            variant="link"
            size="sm"
            disabled={disabled}
            className="h-auto p-0 text-xs"
            onClick={() => {
              setTyping(false)
              onRestore()
            }}
          >
            {t('还原屏幕设置')}
          </Button>
        </div>
      )}
      <FieldMessage
        paths={['display.width', 'display.height', 'display.avail_width', 'display.avail_height']}
      />
    </ModeField>
  )
}

/**
 * WebGL 的厂商和渲染器（GPU 目录里的型号），按声称的系统列：声称 Windows 时是 Direct3D11 的字符串。
 * Apple 芯片的型号决定 CPU 和内存；别的显卡按性能档调到常见的搭配。
 */
function GpuField() {
  const { t } = useLocale()
  const { draft, catalog, replace } = useEditor()
  const os = draftOs(draft, catalog.kernel.platform)
  const pool = gpusFor(catalog, os)
  const gpu = selectedGpu(catalog, draft)
  const custom = getIn(draft, 'graphics.surfaces.webgl2.identity.mode') === 'alias'
  const choose = (id: string) => {
    const next = catalog.gpus.find((item) => item.id === id)
    const chosen = withChipHardware(
      withGpu(draft, catalog, id),
      hardwareSpec(next, catalog.pairing, os),
      catalog.kernel,
      desktopOs(os)!
    )
    replace(chosen)
    if (next && !sameDraft(getIn(chosen, 'hardware'), getIn(draft, 'hardware')))
      toast.add({
        type: 'success',
        title: chipOf(next)
          ? t('已按 {name} 的真实配置调整 CPU 和内存。', { name: next.name })
          : t('已按 {name} 的常见搭配调整 CPU 和内存。', { name: next.name }),
      })
  }
  return (
    <ModeField
      path="graphics"
      label="显卡型号"
      value={custom ? CUSTOM : NATIVE}
      options={nativeModes}
      onChange={(next) => {
        if (next === NATIVE) replace(withGpu(draft, catalog, NATIVE))
        else {
          const first = pool[0]
          if (first) choose(first.id)
        }
      }}
    >
      {custom && (
        <GpuPicker pool={pool} gpu={gpu} sample={gpu && fingerprintGpuSampleFor(gpu, catalog.kernel)} onChange={choose} />
      )}
    </ModeField>
  )
}

function WebgpuField() {
  const { t } = useLocale()
  const { draft, catalog, replace } = useEditor()
  const gpu = selectedGpu(catalog, draft)
  const mode = webgpuMode(draft)
  const hasLimits = Boolean(
    getIn(draft, 'graphics.surfaces.webgpu.limits') ||
    getIn(draft, 'graphics.webgpu.max_texture_dimension_2d')
  )
  const options: readonly { value: WebgpuMode; label: string; disabled?: boolean }[] = [
    { value: 'webgl', label: '跟随显卡', disabled: !gpu?.webgpu },
    { value: 'native', label: '真实' },
    ...(catalog.kernel.webgpuUnavailable
      ? [{ value: 'disabled' as const, label: '禁用', disabled: hasLimits }]
      : []),
  ]
  return (
    <ModeField
      path="graphics.surfaces.webgpu"
      label="WebGPU"
      inline={
        <Tooltip>
          <TooltipTrigger
            type="button"
            className="text-muted-foreground hover:text-foreground"
            aria-label={t('WebGPU 说明')}
          >
            <InfoIcon className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent>
            {t('跟随显卡会使用所选型号的身份信息，实际图形能力仍由本机决定。')}
          </TooltipContent>
        </Tooltip>
      }
      value={mode}
      options={options}
      hint={
        hasLimits
          ? '若要禁用 WebGPU，请先清空手动填写的 WebGPU 上限。'
          : gpu && !gpu.webgpu
            ? '该型号缺少对应的 WebGPU 数据，无法关联。'
            : undefined
      }
      onChange={(next) => replace(withWebgpu(draft, catalog, next))}
    />
  )
}

/**
 * “默认”是声称的系统的设备模板的白名单：声称 Windows 时没有 PingFang、Menlo 这些 Mac 独有的字体。
 * 白名单只能隐藏，不能加出这台电脑没有的字体，所以声称别的系统时写明能出现的有多少个。
 */
function FontsField() {
  const { t } = useLocale()
  const { draft, set, catalog } = useEditor()
  const [open, setOpen] = useState(false)
  const os = draftOs(draft, catalog.kernel.platform)
  const native = !draft.fonts || getIn(draft, 'fonts.mode') === NATIVE
  const device = deviceFonts(catalog, os)
  const platform = desktopOs(os)
  const pool = platform && catalog.moltskin?.fonts[platform]
  const tiers = pool &&
    device?.families && [
      { label: '核心字体', fonts: packageFonts(device, pool) },
      {
        label: '随机组合',
        fonts: typeof draft.seed === 'string' && packageFonts(device, pool, draft.seed),
      },
      { label: '全部模板字体', fonts: device },
    ]
  const mode = native ? NATIVE : sameDraft(draft.fonts, device) ? DEVICE : CUSTOM
  const initial = native
    ? setIn(draft, 'fonts', device ?? { mode: 'generic_native_v1', families: [] })
    : draft
  return (
    <ModeField
      path="fonts"
      label="字体"
      value={mode}
      options={device ? fontModes : fontModes.filter((item) => item.value !== DEVICE)}
      onChange={(next) => {
        if (next === CUSTOM) setOpen(true)
        else set('fonts', next === NATIVE ? undefined : device)
      }}
    >
      {mode === CUSTOM && (
        <PanelSummary
          action="编辑字体"
          paths={['fonts.families', 'fonts.rules']}
          onOpen={() => setOpen(true)}
          summary={t('已选择 {count} 个字体', {
            count: (getIn(draft, 'fonts.families') as string[] | undefined)?.length ?? 0,
          })}
        />
      )}
      {open && (
        <SettingsPanel
          title="选择字体"
          initial={initial}
          onClose={() => setOpen(false)}
          onApply={(next) => set('fonts', next.fonts)}
          valid={(next) => {
            const count = (getIn(next, 'fonts.families') as string[] | undefined)?.length ?? 0
            return count > 0 && count <= 1024
          }}
          footer={<FontCount />}
        >
          <FontChecklist device={device?.families ?? []} tiers={tiers || []} />
        </SettingsPanel>
      )}
    </ModeField>
  )
}

function FontCount() {
  const { t } = useLocale()
  const { draft } = useEditor()
  return t('已选择 {count} 个字体', {
    count: (getIn(draft, 'fonts.families') as string[] | undefined)?.length ?? 0,
  })
}

type Noise = { label: string; supported: boolean; fields: readonly (readonly [path: string, on: unknown])[] }

/** 打开一项噪声要写的字段；内核没有的子项（WebGPU 计算、WebGL 整数）不写，否则内核会拒绝配置。 */
function noiseItems(kernel: FingerprintKernel, currentCanvas: unknown): readonly Noise[] {
  const gecko = kernel.engine === 'gecko' ? kernel : undefined
  const canvasMode = gecko ? 'seeded_text_raster_v1' : 'seeded'
  return [
    {
      label: gecko && currentCanvas !== 'seeded' ? 'Canvas 文字' : 'Canvas',
      supported: (!gecko || gecko.supportedFields.includes('canvas')) &&
        (currentCanvas === undefined || currentCanvas === 'native' || currentCanvas === canvasMode),
      fields: [['canvas.mode', canvasMode]],
    },
    {
      label: 'Canvas 图形',
      supported: Boolean(gecko?.canvasCoverage),
      fields: [['canvas.coverage', 'seeded_v1']],
    },
    {
      label: 'WebGL 边缘',
      supported: Boolean(gecko?.webglSamples),
      fields: [['graphics.webgl.image', 'seeded_v1']],
    },
    {
      label: 'WebGL 图像',
      supported: !gecko,
      fields: [['webgl_image', { mode: 'seeded_v1' }]],
    },
    ...(!gecko ? [
      { label: 'WebGPU 计算', supported: kernel.webglCompute, fields: [['webgl_image.compute', 'seeded_v1']] as const },
      { label: 'WebGL 整数读回', supported: kernel.webglInteger, fields: [['webgl_image.integer', 'seeded_v1']] as const },
    ] : []),
    {
      label: 'AudioContext',
      supported: !gecko || gecko.supportedFields.includes('audio'),
      fields: gecko ? [['audio.mode', 'seeded_graph_v1'], ['audio.analysis', 'seeded_input_v1']] : [['audio.mode', 'seeded_graph_v1']],
    },
    ...(!gecko ? [
      { label: '音频频谱分析', supported: true, fields: [['audio.analysis', 'seeded_input_v1']] as const },
    ] : []),
    { label: '媒体设备标识', supported: !gecko || gecko.supportedFields.includes('media'), fields: [['media.mode', 'seeded_ids']] },
    {
      // Gecko 内核已删除 text_metrics：此项在 Gecko 下只保留「移除」入口（清除旧草稿里的残留值），
      // 不再提供开关；Chromium 内核仍支持，开关保留。
      label: '字体度量',
      supported: !gecko,
      fields: !gecko && kernel.rectPrecision ? [['text_metrics.mode', 'seeded_v1']] : [['text_metrics', { mode: 'seeded_v1' }]],
    },
    ...(!gecko ? [{
      label: 'ClientRects',
      supported: Boolean(kernel.rectPrecision),
      fields: [['text_metrics.rect_precision', 'seeded_v1']] as const,
    }] : []),
    { label: 'SpeechVoices', supported: !gecko, fields: [['speech', { google: true }]] },
  ]
}

function RasterFields() {
  const { t } = useLocale()
  const { catalog: { kernel }, draft, set, disabled } = useEditor()
  const gecko = kernel.engine === 'gecko' ? kernel : undefined
  return [
    { path: 'canvas.path_antialias', label: 'Canvas 路径抗锯齿', supported: gecko?.canvasPathAntialias,
      hint: '关闭后，形状的边缘会更硬。文字和图片缩放不受影响。' },
    { path: 'graphics.webgl.antialias', label: 'WebGL 抗锯齿', supported: gecko?.webglAntialias,
      hint: '关闭后，WebGL 画布不使用多重采样。应用自建的帧缓冲不受影响。' },
  ].map(({ path, label, supported, hint }) => {
    const value = getIn(draft, path)
    if (!supported) {
      if (value === undefined) return null
      return (
        <Button key={path} type="button" variant="outline" size="sm" disabled={disabled} onClick={() => set(path, undefined)}>
          {t('移除 {name}', { name: t(label) })}
        </Button>
      )
    }
    return (
      <ModeField
        key={path}
        path={path}
        label={label}
        hint={hint}
        value={value === false ? 'off' : 'default'}
        options={[{ value: 'default', label: '默认' }, { value: 'off', label: '关闭' }]}
        onChange={(mode) => {
          if (mode === 'off') set(path === 'canvas.path_antialias' ? 'canvas.coverage' : 'graphics.webgl.image', undefined)
          set(path, mode === 'off' ? false : undefined)
        }}
      />
    )
  })
}

function NoiseField() {
  const { t } = useLocale()
  const { draft, set, disabled, catalog } = useEditor()
  const canvas = getIn(draft, 'canvas.mode')
  const items = noiseItems(catalog.kernel, canvas).map(({ label, fields, supported }) => {
    const path = fields[0]![0]
    if (!supported) {
      // 切换内核时保留原值，只允许主动清除。Firefox 本地语音列表不属于 Google 语音开关。
      const paths =
        path === 'speech'
          ? ['speech.google']
          : path === 'media.mode'
            ? ['media']
            : fields.map(([key]) => key)
      if (!paths.some((key) => getIn(draft, key) !== undefined)) return null
      return (
        <Button
          key={label}
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => {
            for (const key of paths) set(key, undefined)
          }}
        >
          {t('移除 {name}', { name: t(label) })}
        </Button>
      )
    }
    const value = getIn(draft, path)
    return (
      <div key={path} className="flex min-w-0 items-center gap-2">
        <Switch
          id={fieldId(path)}
          checked={
            path === 'text_metrics.mode'
              ? value === 'seeded_v1'
              : path === 'media.mode'
                ? value === 'seeded_ids'
                : value !== undefined && !(path === 'canvas.mode' && canvas === 'native')
          }
          disabled={
            disabled || (path.startsWith('webgl_image.') && !getIn(draft, 'webgl_image.mode'))
          }
          onCheckedChange={(checked) => {
            if (checked && path === 'canvas.coverage') set('canvas.path_antialias', undefined)
            if (checked && path === 'graphics.webgl.image')
              set('graphics.webgl.antialias', undefined)
            for (const [key, on] of fields) set(key, checked ? on : undefined)
          }}
        />
        <Label htmlFor={fieldId(path)} className="min-w-0 text-xs break-words">
          {t(label)}
        </Label>
      </div>
    )
  })
  if (!items.some(Boolean)) return null
  const hint =
    catalog.kernel.engine !== 'gecko'
      ? 'WebGPU 计算和 WebGL 整数读回依赖 WebGL 图像，关闭图像时会一并关闭。'
      : catalog.kernel.webglSamples
        ? '图形与 WebGL 边缘按环境采样。关闭抗锯齿会停用对应采样。ClientRects 仅调整小数精度。'
        : undefined
  return (
    <EditorSection id="noise" title="噪声">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-x-3 gap-y-3">
        {items}
      </div>
      {hint && <p className="text-muted-foreground text-xs">{t(hint)}</p>}
    </EditorSection>
  )
}

/**
 * CPU 和内存列出内核在这台电脑上接受的全部常见取值，GPU 是 Apple 芯片时标出芯片真实存在的配置，
 * 切到自定义时先选其中最大的一项；选了芯片没有的配置时，提示由 `identityWarnings` 写在字段下面。
 */
function HardwareFields({ gpu }: { gpu: FingerprintGpu | undefined }) {
  const { t } = useLocale()
  const { draft, catalog, set, disabled } = useEditor()
  const { kernel } = catalog
  const authenticator = getIn(draft, 'hardware.platform_authenticator')
  // 常见取值按网页读到的系统给；Apple 芯片的配置只在声称 macOS 时有意义，Mac 也没有 8 GB 以下的内存。
  const os = desktopOs(draftOs(draft, kernel.platform))!
  const chip = os === 'macos' ? chipOf(gpu) : undefined
  const cores = coreOptions(os, chip, kernel.maxHardwareConcurrency)
  const memory = fingerprintMemoryOptions(kernel.deviceMemoryGib, os)
  const fitCores = chipFit(cores, chip?.cores)
  const fitMemory = chipFit(memory, chip?.memoryGib)
  const hardware = draft.hardware as Record<string, unknown> | undefined
  const cpu = hardware?.hardware_concurrency
  const ram = hardware?.device_memory_gib
  const maxMemory = Math.max(...memory)
  const adjustCpu = typeof cpu === 'number' && cpu > kernel.maxHardwareConcurrency
  const adjustMemory = typeof ram === 'number' && memory.length > 0 && ram > maxMemory
  const mark = (value: number, fit: readonly number[]) =>
    chip && gpu && fit.includes(value) ? gpu.name : undefined
  return (
    <>
      {os === 'windows' && kernel.engine !== 'gecko' && (adjustCpu || adjustMemory) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="text-warning">
            {t('配置超出本机上限')}
            {' · '}
            {[
              adjustCpu && t('CPU {from} 核 → {to} 核', { from: cpu, to: kernel.maxHardwareConcurrency }),
              adjustMemory && t('内存 {from} GB → {to} GB', { from: ram, to: maxMemory }),
            ].filter(Boolean).join(' · ')}
          </p>
          <Button type="button" variant="outline" size="sm" disabled={disabled}
            onClick={() => set('hardware', {
              ...hardware,
              ...(adjustCpu && { hardware_concurrency: kernel.maxHardwareConcurrency }),
              ...(adjustMemory && { device_memory_gib: maxMemory }),
            })}>
            {t('按本机上限调整')}
          </Button>
        </div>
      )}
      <OptionField
        path="hardware.hardware_concurrency"
        label="CPU"
        options={cores.map((value) => ({
          value,
          label: t('{count} 核', { count: value }),
          description: mark(value, fitCores),
        }))}
        initial={fitCores.at(-1)}
      />
      {(memory.length > 0 || getIn(draft, 'hardware.device_memory_gib') !== undefined) && (
        <OptionField
          path="hardware.device_memory_gib"
          label="内存"
          options={memory.map((value) => ({
            value,
            label: `${value} GB`,
            description: mark(value, fitMemory),
          }))}
          initial={fitMemory.at(-1)}
        />
      )}
      {kernel.engine === 'gecko' && kernel.maxTouchPoints && (
        <NumberField
          path="hardware.max_touch_points" label="最大触点数" min={0} max={32}
          hint="留空跟随系统。Firefox 默认将 2 到 32 个触点报告为 5，隐私保护可能进一步限制读数。"
        />
      )}
      {kernel.engine === 'gecko' && kernel.disablePlatformAuthenticator && (
        <ModeField
          path="hardware.platform_authenticator"
          label="平台认证器"
          hint="关闭后 Firefox 不使用 macOS 平台通行密钥服务。"
          value={authenticator === undefined ? 'default' : authenticator ? 'on' : 'off'}
          options={[
            { value: 'default', label: '默认' },
            ...(authenticator === true ? [{ value: 'on', label: '开启', disabled: true }] : []),
            { value: 'off', label: '关闭' },
          ]}
          onChange={(mode) => set('hardware.platform_authenticator', mode === 'off' ? false : undefined)}
        />
      )}
    </>
  )
}

/**
 * 手机：屏幕、显卡、CPU、内存和字体由机型整台带入（推荐值），只读；WebGPU 禁用（上限是这台电脑的显卡）。
 * 和真机对不上的部分（显卡参数、字体渲染）写在“浏览器与系统”的风险提示和下面的提示里。
 */
function PhoneFields() {
  const { t } = useLocale()
  const { draft } = useEditor()
  const display = getIn(draft, 'display') as { width?: number; height?: number; device_scale_factor?: number } | undefined
  const renderer = getIn(draft, 'graphics.surfaces.webgl2.identity.renderer_label') as string | undefined
  const cores = getIn(draft, 'hardware.hardware_concurrency') as number | undefined
  const memory = getIn(draft, 'hardware.device_memory_gib') as number | undefined
  const families = (getIn(draft, 'fonts.families') as string[] | undefined) ?? []
  const battery = getIn(draft, 'battery') as { charging: boolean; level: number } | undefined
  const value = (text: string) => <p className="text-sm">{text}</p>
  const level = battery && { level: Math.round(battery.level * 100) }
  return (
    <>
      <Row label="屏幕">
        {value(display?.width ? `${display.width}×${display.height} @${display.device_scale_factor}x` : t('真实'))}
      </Row>
      <Row label="WebGL">{value(renderer ?? t('真实'))}</Row>
      <Row label="WebGPU">{value(webgpuMode(draft) === 'disabled' ? t('已禁用') : t('真实'))}</Row>
      <Row label="CPU 和内存">
        {value([cores && t('{count} 核', { count: cores }), memory && `${memory} GB`].filter(Boolean).join(' · ') || t('真实'))}
      </Row>
      <Row label="字体">{value(families.length ? t('{count} 个，按机型的系统', { count: families.length }) : t('真实'))}</Row>
      {battery && (
        <Row label="电池">{value(battery.charging ? t('充电中，{level}%', level) : t('使用电池，{level}%', level))}</Row>
      )}
    </>
  )
}

export function DeviceSection({
  onRandomize,
  onRestoreScreen,
}: {
  onRandomize: () => void
  onRestoreScreen: (() => void) | undefined
}) {
  const { t } = useLocale()
  const { catalog, disabled, draft } = useEditor()
  const gpu = selectedGpu(catalog, draft)
  const os = draftOs(draft, catalog.kernel.platform)
  const phone = !desktopOs(os)
  const available = osSupport(catalog, os).status !== 'unavailable'
  return (
    <>
      <EditorSection
        id="device"
        title="设备"
        action={
          <div className="flex flex-wrap justify-end gap-2">
            {catalog.moltskin && <DevicePicker />}
            <Button
              type="button"
              variant="outline"
              size="sm"
              title={t('随机更换硬件、分辨率和指纹种子，保留网络设置')}
              disabled={disabled || !available}
              onClick={onRandomize}
            >
              <ShuffleIcon />
              {t('换一台设备')}
            </Button>
          </div>
        }
      >
        {phone ? (
          <PhoneFields />
        ) : (
          <>
            <ResolutionField onRestore={onRestoreScreen} />
            <HardwareFields gpu={gpu} />
            <FontsField />
          </>
        )}
        <MediaDevicesField />
      </EditorSection>
      {!phone &&
        (catalog.kernel.engine !== 'gecko' ||
          catalog.kernel.supportedFields.includes('graphics') ||
          catalog.kernel.canvasPathAntialias ||
          catalog.kernel.webglAntialias) && (
          <EditorSection id="graphics" title="图形">
            {catalog.kernel.engine === 'gecko' ? (
              <FirefoxGraphics />
            ) : (
              <>
                <GpuField />
                <WebgpuField />
                <GraphicsLimits />
              </>
            )}
            <RasterFields />
          </EditorSection>
        )}
      <NoiseField />
    </>
  )
}
