'use client'

import { fingerprintGpuPlatformSchema, fingerprintGpuProblem } from '@solipaw/contracts'
import { Input } from '@solipaw/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@solipaw/ui/components/native-select'
import { Textarea } from '@solipaw/ui/components/textarea'
import { FormDialog, Labeled, formText } from '@/components/catalog-ui'
import { FormSection } from '@/components/ops-ui'
import { ops } from '@/lib/ops'
import { collection, gpuOptions, type GpuRow } from './gpu-options'

const gpuFieldId = (field: string) => 'gpu-' + field

export function GpuEditor({ gpu, onClose, onSaved }: {
  gpu?: GpuRow
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const locked = !!gpu && gpu.status !== 'candidate'

  async function save(form: FormData) {
    const name = formText(form, 'name')
    const vendor = formText(form, 'vendor')
    const gpuId = locked ? gpu.gpuId : formText(form, 'gpuId')
    if (!name || !vendor || !gpuId) throw new Error('请输入标识、型号和厂商。')
    const platform = fingerprintGpuPlatformSchema.parse(locked ? gpu.platform : formText(form, 'platform'))
    const fields = {
      name, vendor,
      segment: formText(form, 'segment'), tier: formText(form, 'tier'), evidence: formText(form, 'evidence'),
      family: formText(form, 'family') || null, architecture: formText(form, 'architecture') || null,
      releaseYear: optionalNumber(form, 'releaseYear'),
      webgpuVendor: formText(form, 'webgpuVendor') || null,
      webgpuArchitecture: formText(form, 'webgpuArchitecture') || null,
      chipCores: positiveList(form, 'chipCores', '芯片核数', true),
      chipMemoryGib: positiveList(form, 'chipMemoryGib', '芯片内存', false),
      steamSharePct: optionalNumber(form, 'steamSharePct'),
      shareMonth: formText(form, 'shareMonth') || null,
      sourceNote: formText(form, 'sourceNote') || null,
      capabilityProfile: formText(form, 'capabilityProfile') || null,
      vramGb: optionalNumber(form, 'vramGb'),
      notes: formText(form, 'notes') || null,
    }
    const webglVendor = (locked ? gpu.webglVendor : formText(form, 'webglVendor')) || null
    const webglRenderer = (locked ? gpu.webglRenderer : formText(form, 'webglRenderer')) || null
    if (locked) {
      const problem = fingerprintGpuProblem({
        platform, webglVendor, webglRenderer,
        webgpuVendor: fields.webgpuVendor, webgpuArchitecture: fields.webgpuArchitecture,
        ...(fields.chipCores && fields.chipMemoryGib && { chip: { cores: fields.chipCores, memoryGib: fields.chipMemoryGib } }),
      })
      if (problem) throw new Error(problem)
    }

    await ops(gpu ? collection + '/' + gpu.id : collection, {
      method: gpu ? 'PATCH' : 'POST',
      body: {
        ...fields,
        ...(locked ? {} : { gpuId, platform, webglVendor, webglRenderer }),
        ...(gpu ? {} : { status: 'candidate' }),
      },
    })
    onSaved(gpu ? 'GPU 配置已保存。' : 'GPU 已新增为候选。')
  }

  function textField(field: 'gpuId' | 'name' | 'vendor' | 'family' | 'architecture' | 'webglVendor' | 'webglRenderer' |
    'webgpuVendor' | 'webgpuArchitecture' | 'shareMonth' | 'capabilityProfile', label: string,
    { required = false, readOnly = false, maxLength }: { required?: boolean; readOnly?: boolean; maxLength?: number } = {}) {
    const id = gpuFieldId(field)
    return <Labeled label={label} htmlFor={id}>
      <Input id={id} name={field} defaultValue={gpu?.[field] ?? ''} required={required} readOnly={readOnly} maxLength={maxLength}
        spellCheck={false} />
    </Labeled>
  }

  function selectField(field: 'platform' | 'segment' | 'tier' | 'evidence', label: string, readOnly = false) {
    const id = gpuFieldId(field)
    return <Labeled label={label} htmlFor={id}>
      <NativeSelect id={id} name={field} className="w-full" defaultValue={gpu?.[field] ?? ''} required disabled={readOnly}>
        <NativeSelectOption value="" disabled>请选择</NativeSelectOption>
        {gpuOptions[field].map(option => <NativeSelectOption key={option.value} value={option.value}>{option.label}</NativeSelectOption>)}
      </NativeSelect>
    </Labeled>
  }

  function numberField(field: 'releaseYear' | 'steamSharePct' | 'vramGb', label: string, integer = false) {
    const id = gpuFieldId(field)
    return <Labeled label={label} htmlFor={id}>
      <Input id={id} name={field} type="number" min={integer ? undefined : 0} step={integer ? 1 : 'any'}
        defaultValue={gpu?.[field] ?? ''} />
    </Labeled>
  }

  function listField(field: 'chipCores' | 'chipMemoryGib', label: string) {
    const id = gpuFieldId(field)
    const value = Array.isArray(gpu?.[field]) ? gpu[field]?.join(', ') : ''
    return <Labeled label={label} htmlFor={id}>
      <Input id={id} name={field} defaultValue={value} placeholder={field === 'chipCores' ? '8, 10' : '16, 32'} />
    </Labeled>
  }

  function longField(field: 'sourceNote' | 'notes', label: string) {
    const id = gpuFieldId(field)
    return <Labeled label={label} htmlFor={id}>
      <Textarea id={id} name={field} rows={3} defaultValue={gpu?.[field] ?? ''} />
    </Labeled>
  }

  return <FormDialog title={gpu ? '编辑 GPU' : '新增 GPU'} size="lg"
    description={locked ? '标识、系统和 WebGL 标识已锁定，以保留现有指纹引用。' : '候选项可先保存。启用前请核对真实采样的图形标识。'}
    confirmLabel="保存 GPU" onSave={save} onClose={onClose}>
    <FormSection title="型号" columns={4}>
      {textField('gpuId', '标识', { required: true, readOnly: locked, maxLength: 100 })}
      {textField('name', '型号', { required: true, maxLength: 200 })}
      {textField('vendor', '厂商', { required: true, maxLength: 100 })}
      {selectField('platform', '系统', locked)}
      {selectField('segment', '形态')}
      {selectField('tier', '性能档')}
      {selectField('evidence', '来源可信度')}
      {numberField('steamSharePct', '份额（%）')}
    </FormSection>
    <FormSection title="WebGL 标识" columns={2}>
      {textField('webglVendor', 'WebGL 厂商', { readOnly: locked, maxLength: 512 })}
      {textField('webglRenderer', 'WebGL 渲染器', { readOnly: locked, maxLength: 512 })}
    </FormSection>
    <details className="rounded-lg border p-4">
      <summary className="cursor-pointer text-sm font-medium">更多 GPU 元数据</summary>
      <div className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {textField('family', '系列', { maxLength: 200 })}
          {textField('architecture', '架构', { maxLength: 100 })}
          {numberField('releaseYear', '发布年份', true)}
          {textField('shareMonth', '份额月份')}
          {textField('webgpuVendor', 'WebGPU 厂商', { maxLength: 512 })}
          {textField('webgpuArchitecture', 'WebGPU 架构', { maxLength: 512 })}
          {listField('chipCores', 'Apple 芯片核数')}
          {listField('chipMemoryGib', 'Apple 芯片内存（GiB）')}
          {textField('capabilityProfile', '能力档案')}
          {numberField('vramGb', '显存（GB）')}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {longField('sourceNote', '出处')}
          {longField('notes', '备注')}
        </div>
      </div>
    </details>
  </FormDialog>
}

function optionalNumber(form: FormData, field: string) {
  const value = formText(form, field)
  return value ? Number(value) : null
}

function positiveList(form: FormData, field: string, label: string, integer: boolean) {
  const value = formText(form, field)
  if (!value) return null
  const values = value.split(/[,，]/).map(part => Number(part.trim()))
  if (!values.every(number => Number.isFinite(number) && number > 0 && (!integer || Number.isSafeInteger(number)))) {
    throw new Error(label + '请用逗号分隔' + (integer ? '正整数' : '正数') + '。')
  }
  return values
}
