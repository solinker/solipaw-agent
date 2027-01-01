import {
  firefoxSampleWebgl,
  firefoxSampleWebgpu,
  getIn,
  draftOs,
  gpusFor,
  firefoxGraphics,
  webgl,
  webgpu,
  withFirefoxGraphics,
  type FirefoxWebglMode,
  type FirefoxWebgpuMode,
} from '@solipaw/contracts'
import { GraphicsLimits } from './graphics-limits'
import { useLocale } from '@/i18n/locale-provider'
import { Field, FieldMessage, ModeField, TextField, useEditor } from './fields'
import { GpuPicker } from './gpu-picker'


/** Firefox 自有的 WebGL 和 WebGPU 标签。选择硬件不改变本机的渲染能力。 */
export function FirefoxGraphics() {
  const { t } = useLocale()
  const { catalog, draft, replace } = useEditor()
  const { kernel } = catalog
  if (kernel.engine !== 'gecko' || !kernel.supportedFields.includes('graphics')) return null
  const pool = gpusFor(catalog, draftOs(draft, kernel.platform))
  const { gpu, sample, glMode, gpuMode, selection } = firefoxGraphics(draft, catalog)
  const labels = getIn(draft, webgl) as { vendor: string; renderer: string } | undefined
  const canLink = Boolean(labels?.vendor && labels.renderer)
  const glSample = sample && firefoxSampleWebgl(sample)
  const gpuSample = sample && firefoxSampleWebgpu(sample)
  const info = getIn(draft, webgpu) as { vendor: string; description: string } | undefined
  return (
    <>
      {kernel.webglMetadata && (
        <Field path="graphics" label="显卡型号" hint="按目标系统选择显卡。标签可更改，渲染后端和能力上限仍由本机决定。">
          <GpuPicker
            pool={pool}
            gpu={gpu}
            sample={sample}
            onClear={selection ? () => replace(withFirefoxGraphics(draft, catalog, { type: 'model', gpu: undefined })) : undefined}
            onChange={(id) => {
              const model = pool.find((item) => item.id === id)
              if (model) replace(withFirefoxGraphics(draft, catalog, { type: 'model', gpu: model }))
            }}
          />
          {selection && !gpu && <p className="text-warning text-xs">{t('原型号已不在当前目录中，已有标签保持不变。')}</p>}
          <FieldMessage paths={['gpu_selection']} />
        </Field>
      )}
      <ModeField<FirefoxWebglMode>
        path={webgl}
        label="WebGL 标签"
        value={glMode}
        options={[
          { value: 'native', label: '默认' },
          ...(kernel.webglMetadata ? [
            { value: 'hardware' as const, label: '按硬件', disabled: !gpu },
            { value: 'sample' as const, label: '原版样本', disabled: !glSample },
            { value: 'custom' as const, label: '自定义' },
          ] : []),
          { value: 'hidden', label: '隐藏' },
        ]}
        hint={glMode === 'custom' ? 'WebGL 1 和 2 使用相同的厂商与渲染器标签，不改变显卡能力。'
          : !gpu && kernel.webglMetadata ? '选择显卡后可按型号或实测样本设置标签。' : undefined}
        onChange={(mode) => replace(withFirefoxGraphics(draft, catalog, { type: 'webgl', mode }))}
      >
        {(glMode === 'hardware' || glMode === 'sample') && labels && (
          <p className="text-muted-foreground text-xs break-all">{labels.vendor} · {labels.renderer}</p>
        )}
        {sample && !glSample && <p className="text-muted-foreground text-xs">{t('样本没有可用于 WebGL 1 和 2 的共同标签。')}</p>}
      </ModeField>
      {glMode === 'custom' && (
        <>
          <TextField path={webgl + '.vendor'} label="WebGL 厂商" keepEmpty />
          <TextField path={webgl + '.renderer'} label="WebGL 渲染器" keepEmpty />
        </>
      )}
      <ModeField<FirefoxWebgpuMode>
        path={webgpu}
        label="WebGPU"
        value={gpuMode}
        options={[
          { value: 'native', label: '默认' },
          ...(kernel.webgpuMetadata ? [
            { value: 'webgl' as const, label: '基于 WebGL', disabled: !canLink },
            { value: 'sample' as const, label: '原版样本', disabled: !gpuSample },
            { value: 'custom' as const, label: '自定义' },
          ] : []),
          ...(kernel.webgpuUnavailable ? [{ value: 'disabled' as const, label: '禁用' }] : []),
        ]}
        hint={gpuMode === 'disabled' ? '页面无法获取适配器。'
          : sample && !gpuSample ? '该样本没有可用的 WebGPU 标签。默认保留本机返回值。'
          : kernel.webgpuMetadata && !canLink ? '设置 WebGL 标签后可以关联厂商和渲染器。' : undefined}
        onChange={(mode) => replace(withFirefoxGraphics(draft, catalog, { type: 'webgpu', mode }))}
      >
        {gpuMode === 'sample' && info && <p className="text-muted-foreground text-xs break-all">{info.vendor} · {info.description}</p>}
      </ModeField>
      {gpuMode === 'custom' && (
        <>
          <TextField path={webgpu + '.vendor'} label="WebGPU 厂商" keepEmpty />
          <TextField path={webgpu + '.description'} label="WebGPU 描述" keepEmpty />
          <TextField path={webgpu + '.architecture'} label="WebGPU 架构" />
          <TextField path={webgpu + '.device'} label="WebGPU 设备" />
        </>
      )}
      {gpuMode !== 'disabled' && kernel.webgpuSharedStageLimit && (
        <GraphicsLimits firefox />
      )}
    </>
  )
}
