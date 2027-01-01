import type { FingerprintOs } from '@solipaw/contracts'

export const mediaKinds = ['audioinput', 'videoinput', 'audiooutput'] as const
export type MediaKind = (typeof mediaKinds)[number]

/** 内核每类 0–16 个设备（config-spec 第 10 节）。 */
export const MEDIA_MAX = 16

const macBase: Record<MediaKind, string> = {
  audioinput: 'MacBook Pro Microphone',
  videoinput: 'FaceTime HD Camera',
  audiooutput: 'MacBook Pro Speakers',
}

const genericBase = { audioinput: 'Microphone', videoinput: 'Camera', audiooutput: 'Speakers' }

// 只为新设备生成名字，避免把 Mac 型号带进其他系统。
export function mediaDefaultLabel(kind: MediaKind, index: number, os: FingerprintOs): string {
  const name = (os === 'macos' ? macBase : genericBase)[kind]
  if (index > 0) return name + ' ' + (index + 1)
  return kind === 'videoinput' ? name : 'Default - ' + name
}

/** 数量改成 `count`：多出的设备补默认名，少出的截掉；0 时没有名单。 */
export function fitMediaLabels(
  kind: MediaKind,
  count: number,
  current: readonly string[] | undefined,
  os: FingerprintOs
): string[] | undefined {
  if (count <= 0) return undefined
  return Array.from(
    { length: count },
    (_, index) => current?.[index] ?? mediaDefaultLabel(kind, index, os)
  )
}
