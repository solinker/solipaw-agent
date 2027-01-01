import { APIError, type CollectionBeforeChangeHook, type CollectionConfig } from 'payload'
import {
  fingerprintGpuEvidences,
  fingerprintGpuPlatforms,
  fingerprintGpuProblem,
  fingerprintGpuSegments,
  fingerprintGpuTiers,
  type FingerprintGpuPlatform,
} from '@solipaw/contracts'
import { platformAdmin } from '../access/identity'

const options = (values: readonly string[]) => values.map((value) => ({ label: value, value }))
const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)
const numbers = (value: unknown) =>
  Array.isArray(value) && value.length && value.every((item) => typeof item === 'number' && item > 0)

/** 旧配置引用 WebGL 字符串，GPU 样本和编辑器选项引用稳定标识。启用后保留两种关联。 */
const check: CollectionBeforeChangeHook = ({ data, originalDoc, operation }) => {
  const row = { ...originalDoc, ...data } as Record<string, unknown>
  const status = row.status
  if (operation === 'update' && originalDoc?.status && originalDoc.status !== 'candidate') {
    for (const key of ['gpuId', 'platform', 'webglVendor', 'webglRenderer'] as const)
      if (row[key] !== originalDoc[key]) throw new APIError('启用过的型号不能更改标识、系统或 WebGL 字符串。请下线后新建型号。', 400)
  }
  if (status === 'candidate') return data
  const chip = numbers(row.chipCores) && numbers(row.chipMemoryGib) ? { cores: row.chipCores as number[], memoryGib: row.chipMemoryGib as number[] } : undefined
  const problem = fingerprintGpuProblem({
    platform: row.platform as FingerprintGpuPlatform,
    webglVendor: text(row.webglVendor),
    webglRenderer: text(row.webglRenderer),
    webgpuVendor: text(row.webgpuVendor),
    webgpuArchitecture: text(row.webgpuArchitecture),
    ...(chip && { chip }),
  })
  if (problem) throw new APIError(problem, 400)
  if (row.platform === 'android') throw new APIError('Android 型号要等手机配置上线、并在真机上确认字符串后才能启用', 400)
  return data
}

/**
 * 桌面端通过 `kernels.gpus` 读取硬件目录和各内核独立的真机样本。
 * 候选只在后台可见；启用的可以选；下线的不再供选择，但仍下发，因为旧配置里还引用着它的字符串。
 */
export const FingerprintGpus: CollectionConfig = {
  slug: 'fingerprint-gpus',
  labels: { singular: '指纹 GPU', plural: '指纹 GPU' },
  admin: {
    group: '内置浏览器',
    useAsTitle: 'name',
    defaultColumns: ['name', 'platform', 'vendor', 'segment', 'steamSharePct', 'evidence', 'status'],
    description:
      '硬件目录按系统维护，原有 WebGL 和 WebGPU 标签供 Chromium 使用。各浏览器的真机样本按型号标识、内核和版本单独导入。',
    listSearchableFields: ['name', 'webglRenderer', 'gpuId'],
  },
  access: { create: platformAdmin, read: platformAdmin, update: platformAdmin, delete: platformAdmin },
  hooks: { beforeChange: [check] },
  indexes: [{ fields: ['webglVendor', 'webglRenderer'], unique: true }],
  fields: [
    {
      name: 'status',
      label: '状态',
      type: 'select',
      required: true,
      defaultValue: 'candidate',
      options: [
        { label: '候选（不下发）', value: 'candidate' },
        { label: '启用', value: 'active' },
        { label: '下线（不可选，仍下发）', value: 'retired' },
      ],
    },
    {
      name: 'gpuId',
      label: '标识',
      type: 'text',
      required: true,
      unique: true,
      admin: { description: '稳定标识，如 windows-nvidia-geforce-gtx-1050。' },
    },
    {
      type: 'row',
      fields: [
        { name: 'platform', label: '系统', type: 'select', required: true, options: options(fingerprintGpuPlatforms) },
        { name: 'vendor', label: '厂商', type: 'text', required: true },
        { name: 'name', label: '型号', type: 'text', required: true },
      ],
    },
    {
      type: 'row',
      fields: [
        { name: 'family', label: '系列', type: 'text' },
        { name: 'architecture', label: '架构', type: 'text' },
        { name: 'releaseYear', label: '发布年份', type: 'number' },
      ],
    },
    {
      type: 'row',
      fields: [
        { name: 'segment', label: '形态', type: 'select', required: true, options: options(fingerprintGpuSegments) },
        {
          name: 'tier',
          label: '性能档',
          type: 'select',
          required: true,
          options: options(fingerprintGpuTiers),
          admin: { description: '决定整机常见的 CPU 核数和内存搭配。' },
        },
      ],
    },
    {
      name: 'webglVendor',
      label: 'WebGL 厂商（UNMASKED_VENDOR）',
      type: 'text',
      admin: { description: '启用后不能改。Windows：Google Inc. (NVIDIA)；macOS：Google Inc. (Apple)。' },
    },
    {
      name: 'webglRenderer',
      label: 'WebGL 渲染器（UNMASKED_RENDERER）',
      type: 'text',
      admin: { description: '启用后不能改。整条使用，不要自己改写。' },
    },
    {
      type: 'row',
      fields: [
        { name: 'webgpuVendor', label: 'WebGPU 厂商', type: 'text' },
        {
          name: 'webgpuArchitecture',
          label: 'WebGPU 架构',
          type: 'text',
          admin: { description: 'Dawn 按设备号查表的结果；查不到时留空，这块 GPU 就不能做 WebGPU 别名。' },
        },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'chipCores',
          label: '芯片核数（仅 Apple）',
          type: 'json',
          admin: { description: '整机可能的逻辑处理器数，如 [8, 10]。' },
        },
        {
          name: 'chipMemoryGib',
          label: '芯片内存 GiB（仅 Apple）',
          type: 'json',
          admin: { description: '按 navigator.deviceMemory 的口径（向下取 2 的幂，上限 32），如 [16, 32]。' },
        },
      ],
    },
    {
      type: 'row',
      fields: [
        { name: 'steamSharePct', label: '份额（%）', type: 'number', min: 0, admin: { description: '随机选型的权重：该型号在这个系统的网页用户里的占比（web3dsurvey 采样，见 source_note）；没有份额的型号不进随机池。' } },
        { name: 'shareMonth', label: '份额月份', type: 'text', admin: { description: '如 2026-10。' } },
      ],
    },
    {
      name: 'evidence',
      label: '来源可信度',
      type: 'select',
      required: true,
      options: options(fingerprintGpuEvidences),
      admin: { description: 'measured 真机读到；observed 公开库出现过；derived 按已验证格式生成；documented 只有命名规则。' },
    },
    { name: 'sourceNote', label: '出处', type: 'textarea', admin: { description: '来源、采集日期，如 checkproxy 排名、Steam 月份。' } },
    {
      type: 'row',
      fields: [
        { name: 'capabilityProfile', label: '能力档案', type: 'text', admin: { description: 'solibrowser 的 capability_profile，如 d3d-nvidia。' } },
        { name: 'vramGb', label: '显存 GB', type: 'number', min: 0 },
      ],
    },
    { name: 'notes', label: '备注', type: 'textarea' },
  ],
}
