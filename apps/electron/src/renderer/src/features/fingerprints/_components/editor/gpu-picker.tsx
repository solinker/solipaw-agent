import {
  fingerprintGpuSampleFor,
  type FingerprintGpu,
  type FingerprintGpuSample,
  type FingerprintKernel,
  fieldId,
  measuredGraphics,
  randomItem,
  osName,
} from '@solipaw/contracts'
import { useRef } from 'react'
import { ShuffleIcon, XIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@solipaw/ui/components/select'
import { useLocale } from '@/i18n/locale-provider'
import { FingerprintPresetPicker, type PresetOption } from '../fingerprint-preset-picker'
import { useEditor } from './fields'

const backendNames = {
  metal: 'Metal', d3d11: 'Direct3D 11', d3d12: 'Direct3D 12', opengl: 'OpenGL', vulkan: 'Vulkan', unknown: '',
}
const segmentNames: Record<string, string> = {
  desktop: '台式机显卡',
  laptop: '笔记本显卡',
  integrated: '核显',
  apu: 'APU 核显',
  workstation: '工作站显卡',
  both: '台式机和笔记本',
}
/**
 * 有同系统、同内核实测的型号优先，其余按份额和形态分组。技术参数只用于搜索。
 * 同一个型号名在真机上有好几个设备号（核显和 APU 尤其多，如 Intel UHD Graphics 有二十几个），名字相同的在后面标设备号区分。
 */
function gpuOptions(models: readonly FingerprintGpu[], t: (text: string) => string, kernel: FingerprintKernel): PresetOption[] {
  const measured = new Set(models.filter((gpu) => fingerprintGpuSampleFor(gpu, kernel)))
  const sorted = [...models].sort((a, b) => Number(measured.has(b)) - Number(measured.has(a)) ||
    (b.share ?? -1) - (a.share ?? -1) || a.name.localeCompare(b.name))
  const groups = [...new Set(sorted.map((item) => item.segment))]
  const counts = new Map<string, number>()
  for (const item of sorted) counts.set(item.name, (counts.get(item.name) ?? 0) + 1)
  const deviceId = (item: FingerprintGpu) => /\(0x0*([0-9A-Fa-f]+)\)/.exec(item.webgl.renderer)?.[1]?.toUpperCase()
  return groups.flatMap((segment) =>
    sorted
      .filter((item) => item.segment === segment)
      .map((item) => ({
        value: item.id,
        label: counts.get(item.name)! > 1 && deviceId(item) ? `${item.name} · 0x${deviceId(item)}` : item.name,
        ...(item.status === 'retired' && { description: t('已下线') }),
        keywords: [item.family, item.vendor, item.architecture, item.year, item.webgl.renderer].join(' '),
        group: segmentNames[segment] ?? segment,
      }))
  )
}

export function GpuPicker({
  gpu,
  pool,
  sample,
  onChange,
  onClear,
}: {
  gpu: FingerprintGpu | undefined
  pool: readonly FingerprintGpu[]
  sample: FingerprintGpuSample | undefined
  onChange: (id: string) => void
  onClear?: () => void
}) {
  const { catalog, disabled } = useEditor()
  const { t } = useLocale()
  const vendors = [...new Set(pool.map((item) => item.vendor))]
  const models = gpu ? pool.filter((item) => item.vendor === gpu.vendor) : pool
  const alternatives = models.filter((item) => item.id !== gpu?.id)
  const round = useRef<{ last: string; seen: Set<string> } | null>(null)

  function shuffleGpu() {
    if (!alternatives.length) return
    // 手选或切换设备后以当前型号开始新一轮。局部换卡不使用整机生成的市场份额权重。
    const previous = round.current
    const seen = previous && previous.last === gpu?.id ? previous.seen : new Set(gpu ? [gpu.id] : [])
    const remaining = alternatives.filter((item) => !seen.has(item.id))
    if (!remaining.length) seen.clear()
    const next = randomItem(remaining.length ? remaining : alternatives)
    seen.add(next.id)
    round.current = { last: next.id, seen }
    onChange(next.id)
  }

  const options = gpuOptions(
    gpu && !models.includes(gpu) ? [gpu, ...models] : models,
    t,
    catalog.kernel
  )
  const measured = measuredGraphics(catalog, gpu?.webgl.renderer)
  const gl = sample?.webgl2 ?? sample?.webgl1
  const info = sample?.webgpu
  const adapter =
    info &&
    [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' · ')
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
      {vendors.length > 1 && (
        <Select
          value={gpu?.vendor ?? ''}
          disabled={disabled}
          onValueChange={(vendor) => {
            if (!vendor) return
            const candidates = pool.filter((item) => item.vendor === vendor)
            const measured =
              catalog.kernel.engine === 'gecko' &&
              candidates.find((item) => fingerprintGpuSampleFor(item, catalog.kernel))
            const first = measured || candidates[0]
            if (first) onChange(first.id)
          }}
        >
          <SelectTrigger aria-label={t('GPU 厂商')} className="col-span-2 w-full">
            <SelectValue>{gpu?.vendor ?? t('全部厂商')}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {vendors.map((vendor) => (
              <SelectItem key={vendor} value={vendor}>
                {vendor}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <FingerprintPresetPicker
        id={catalog.kernel.engine === 'gecko' ? fieldId('gpu_selection') : undefined}
        label={t('GPU 型号')}
        value={gpu?.id ?? ''}
        options={options}
        placeholder="选择 GPU 型号"
        disabled={disabled || !options.length}
        onChange={onChange}
      />
      <div className="flex gap-1">
        {onClear && (
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={t('清除显卡型号')}
            title={t('清除显卡型号')}
            disabled={disabled}
            onClick={onClear}
          >
            <XIcon />
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t('换一个 GPU')}
          title={t('随机更换 GPU 型号，保留指纹种子')}
          disabled={disabled || !alternatives.length}
          onClick={shuffleGpu}
        >
          <ShuffleIcon />
        </Button>
      </div>
      {!pool.length && (
        <p className="text-muted-foreground col-span-2 text-xs" role="status">
          {t('当前系统暂无可选的显卡型号。')}
        </p>
      )}
      {(sample || measured) && (
        <details className="text-muted-foreground col-span-2 min-w-0 space-y-1 text-xs break-words">
          <summary className="cursor-pointer">{t('查看实测数据')}</summary>
          {!sample && measured && (
            <p>
              {t('内置实测')} · Chromium {measured.version} · {t('子组范围')}{' '}
              {measured.subgroup.join('–')}
            </p>
          )}
          {sample && (
            <>
              <p>
                {t('原版实测')} · {sample.engine === 'gecko' ? 'Firefox' : 'Chromium'}{' '}
                {sample.version} · {osName[sample.platform]} {sample.osVersion}
                {backendNames[sample.backend] && ' · ' + backendNames[sample.backend]}
              </p>
              <p>WebGL · {gl?.unmaskedRenderer ?? gl?.renderer ?? t('原版未提供渲染器')}</p>
              <p>WebGPU · {info ? adapter || t('原版适配器信息为空') : t('原版未返回适配器')}</p>
            </>
          )}
        </details>
      )}
    </div>
  )
}
