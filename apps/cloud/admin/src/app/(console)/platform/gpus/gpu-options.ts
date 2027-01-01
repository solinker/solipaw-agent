import {
  fingerprintGpuEvidences, fingerprintGpuPlatforms, fingerprintGpuSegments, fingerprintGpuStatuses, fingerprintGpuTiers,
  type FingerprintGpu, type FingerprintGpuPlatform,
} from '@solipaw/contracts'

export const collection = 'fingerprint-gpus'
export const statuses = ['candidate', ...fingerprintGpuStatuses] as const

export type GpuRow = Pick<FingerprintGpu, 'platform' | 'name' | 'vendor' | 'segment' | 'tier' | 'evidence'> & {
  id: number
  gpuId: string
  status: typeof statuses[number]
  family?: string | null
  architecture?: string | null
  releaseYear?: number | null
  webglVendor?: string | null
  webglRenderer?: string | null
  webgpuVendor?: string | null
  webgpuArchitecture?: string | null
  chipCores?: number[] | null
  chipMemoryGib?: number[] | null
  steamSharePct?: number | null
  shareMonth?: string | null
  sourceNote?: string | null
  capabilityProfile?: string | null
  vramGb?: number | null
  notes?: string | null
}

export const platformLabels: Record<FingerprintGpuPlatform, string> = {
  macos: 'macOS', windows: 'Windows', linux: 'Linux', android: 'Android',
}
export const statusLabels: Record<GpuRow['status'], string> = { candidate: '候选', active: '已启用', retired: '已下线' }
const segmentLabels: Record<GpuRow['segment'], string> = {
  desktop: '台式机', laptop: '笔记本', integrated: '集成显卡', apu: 'APU',
  workstation: '工作站', both: '台式机和笔记本', mobile: '移动设备',
}
const tierLabels: Record<GpuRow['tier'], string> = {
  entry: '入门', mid: '中端', high: '高端', workstation: '工作站', integrated: '集成显卡', apple: 'Apple 芯片', mobile: '移动设备',
}
const evidenceLabels: Record<GpuRow['evidence'], string> = {
  measured: '真机测量', observed: '公开采样', derived: '按已验证格式推导', documented: '仅厂商命名',
}

const labelOptions = <T extends string>(values: readonly T[], labels: Record<T, string>) =>
  values.map(value => ({ value, label: labels[value] }))

export const gpuOptions = {
  platform: labelOptions(fingerprintGpuPlatforms, platformLabels),
  status: labelOptions(statuses, statusLabels),
  segment: labelOptions(fingerprintGpuSegments, segmentLabels),
  tier: labelOptions(fingerprintGpuTiers, tierLabels),
  evidence: labelOptions(fingerprintGpuEvidences, evidenceLabels),
}
