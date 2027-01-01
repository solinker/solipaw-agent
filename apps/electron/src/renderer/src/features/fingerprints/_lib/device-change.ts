import { deviceFields, replaceDevice, sameDraft, type FingerprintDraft } from '@solipaw/contracts'

/** 撤销和切换只写设备字段，避免回退用户随后编辑的网络、权限等设置。 */
export { deviceFields, replaceDevice }

const labels: Record<string, string> = {
  seed: '指纹种子',
  display: '屏幕',
  hardware: 'CPU 和内存',
  user_agent: '浏览器与系统',
  graphics: '显卡',
  gpu_selection: '显卡',
  fonts: '字体',
  media: '媒体设备',
}

export function planDeviceChange(
  current: FingerprintDraft,
  generated: FingerprintDraft,
  baseline: FingerprintDraft
) {
  const before = deviceFields(current)
  const after = deviceFields(generated)
  const changes = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) => !sameDraft(before[key], after[key]) && !sameDraft(before[key], baseline[key])
  )
  const overwritten = [...new Set(changes.map((key) => labels[key] ?? '设备'))]
  return { before, after, overwritten, seedChanged: before.seed !== after.seed }
}
