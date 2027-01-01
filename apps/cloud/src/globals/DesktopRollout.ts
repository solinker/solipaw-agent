import { APIError, type GlobalConfig } from 'payload'
import { compareReleaseVersions, desktopReleaseTargets, desktopReleaseVersionSchema } from '@solipaw/contracts/desktop-release'
import { isPlatformAdmin } from '../access/identity'
import { DesktopReleaseError, desktopReleaseService } from '../services/desktop-releases'

// 灰度只决定客户端自动更新。官网始终链接到 GitHub Releases 的公开稳定版。
export const DesktopRollout: GlobalConfig = {
  slug: 'desktop-rollout', label: '灰度发布', admin: { group: '桌面客户端' },
  access: { read: ({ req }) => isPlatformAdmin(req), update: ({ req }) => isPlatformAdmin(req) },
  hooks: {
    beforeChange: [async ({ data, originalDoc }) => {
      const pick = (field: 'stableVersion' | 'candidateVersion' | 'minimumVersion') =>
        (data[field] === undefined ? originalDoc?.[field] : data[field])?.trim() || null
      const stable = pick('stableVersion'), candidate = pick('candidateVersion'), minimum = pick('minimumVersion')
      const percent = data.percent === undefined ? originalDoc?.percent ?? 0 : data.percent
      for (const [label, version] of [['稳定版本', stable], ['灰度版本', candidate], ['最低可用版本', minimum]] as const)
        if (version && !desktopReleaseVersionSchema.safeParse(version).success) throw new APIError(`${label}的格式为 1.2.3`, 400)
      if (candidate && !stable) throw new APIError('设置灰度版本前先填写稳定版本', 400)
      if (candidate && stable && compareReleaseVersions(candidate, stable) <= 0) throw new APIError('灰度版本必须高于稳定版本', 400)
      if (minimum && !stable) throw new APIError('设置最低可用版本前先填写稳定版本', 400)
      if (minimum && stable && compareReleaseVersions(minimum, stable) > 0) throw new APIError('最低可用版本不能高于稳定版本', 400)
      if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new APIError('灰度比例为 0 到 100 的整数', 400)
      if (stable) await assertPublished(stable, true)
      if (candidate) await assertPublished(candidate, false)
      return { ...data, stableVersion: stable, candidateVersion: candidate, minimumVersion: minimum, percent }
    }],
  },
  fields: [
    { name: 'stableVersion', label: '稳定版本', type: 'text', admin: { placeholder: '留空跟随 GitHub 最新正式版' } },
    { name: 'candidateVersion', label: '灰度版本', type: 'text' },
    { name: 'percent', label: '灰度比例（%）', type: 'number', required: true, defaultValue: 0, min: 0, max: 100 },
    { name: 'earlyDevices', label: '优先更新的设备', type: 'relationship', relationTo: 'devices', hasMany: true },
    { name: 'minimumVersion', label: '最低可用版本', type: 'text', admin: { placeholder: '留空：不限制' } },
  ],
}

// 稳定版需覆盖全部平台，避免设置最低版本后有客户端无法升级。
async function assertPublished(version: string, stable: boolean) {
  try {
    const release = await desktopReleaseService.version(version)
    if (stable && desktopReleaseTargets.some(({ id }) => !release.targets.some((target) => target.id === id)))
      throw new APIError('稳定版本必须包含所有平台的安装包', 400)
  } catch (error) {
    if (error instanceof APIError) throw error
    if (error instanceof DesktopReleaseError && error.status === 404) throw new APIError(`版本 ${version} 尚未发布`, 400)
    throw new APIError('桌面发布目录暂时不可用，请稍后重试', 503)
  }
}
