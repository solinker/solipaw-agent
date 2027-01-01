import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 上一版的配置契约是 strictObject，没有 `config.os`：写进去后它读列表会报输出校验失败。
export const effect: MigrationEffect = { compatible: false }

type Os = 'macos' | 'windows' | 'linux' | 'android' | 'ios'
type Hints = { platform?: string; platform_version?: string; architecture?: string; bitness?: string; wow64?: boolean }
type Custom = { navigator_platform?: string; client_hints?: string; hints?: Hints }
type UserAgent = Record<string, unknown> & { custom?: Custom }
type Config = Record<string, unknown> & {
  os?: Os
  form_factor?: string
  user_agent?: UserAgent
  fonts?: { families?: string[] }
  graphics?: { surfaces?: Record<string, { identity?: { renderer_label?: string } }> }
}

const hintOses: Record<string, Os> = { macOS: 'macos', Windows: 'windows', Linux: 'linux', Android: 'android' }
const mobile = (os: Os) => os === 'android' || os === 'ios'

/**
 * 原生写法的配置声称的是生成它时内核所在的系统，配置里没记，只能从内核写进去的东西推断：
 * 显卡标签（Metal / OpenGL Engine 是 Mac，Direct3D 是 Windows，其余 OpenGL、Vulkan 是 Linux），其次是字体，最后是架构。
 */
function nativeOs(config: Config): Os {
  const labels = Object.values(config.graphics?.surfaces ?? {}).map((surface) => surface.identity?.renderer_label ?? '').join(' ')
  if (/Metal|OpenGL Engine|\(Apple/.test(labels)) return 'macos'
  if (/Direct3D|D3D/.test(labels)) return 'windows'
  if (/OpenGL|Vulkan|Mesa/.test(labels)) return 'linux'
  const fonts = new Set(config.fonts?.families ?? [])
  if (fonts.has('Segoe UI')) return 'windows'
  if (fonts.has('Helvetica Neue') || fonts.has('Apple Color Emoji')) return 'macos'
  if (fonts.has('DejaVu Sans') || fonts.has('Liberation Sans')) return 'linux'
  return config.user_agent?.architecture === 'arm' ? 'macos' : 'windows'
}

/** 上一版 `fingerprintClaimedOs` 的判断：iPhone 不发 UA-CH，其余看 UA-CH 的平台名，都没有时是内核所在的系统。 */
function claimedOs(config: Config): Os {
  const custom = config.user_agent?.custom
  if (custom?.client_hints === 'none' && custom.navigator_platform === 'iPhone') return 'ios'
  return hintOses[custom?.hints?.platform ?? ''] ?? nativeOs(config)
}

/** 桌面系统的身份改按原生写法存：自定义身份里的系统版本、架构挪回 `user_agent`，启动时按内核再换算。 */
function nativeUserAgent({ custom, ...rest }: UserAgent): UserAgent {
  const hints = custom?.hints ?? {}
  return {
    ...rest,
    ...(hints.platform_version && /^\d+\.\d+\.\d+$/.test(hints.platform_version) && { platform_version: hints.platform_version }),
    ...((hints.architecture === 'arm' || hints.architecture === 'x86') && { architecture: hints.architecture }),
    ...(hints.bitness === '64' && { bitness: '64' }),
    ...(hints.wow64 === false && { wow64: false }),
  }
}

export function withOs(config: Config): Config {
  const os = claimedOs(config)
  const next: Config = { ...config, os }
  if (mobile(os)) next.form_factor = 'mobile'
  else {
    if (next.form_factor === 'mobile') delete next.form_factor
    if (next.user_agent?.custom) next.user_agent = nativeUserAgent(next.user_agent)
  }
  return next
}

/**
 * 配置写明声称的系统（2026-11-29 起 `config.os` 必填，`docs/fingerprint-editor.md`）：给还没有 `os` 的配置补上，
 * 按上一版的判断推断；声称桌面系统的自定义身份改回原生写法。已删除的配置一起补，免得恢复后读不出来。
 * 不改 `revision`：内容的含义没变，打开着的编辑器照常保存。
 * `down` 只去掉 `os`，改回原生写法的身份不再换回自定义身份（上一版按内核所在的系统打开它们）。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  const { rows } = await db.execute(sql`SELECT id, config FROM solinker_fingerprints WHERE NOT (config ? 'os')`)
  for (const row of rows as { id: string; config: Config }[]) {
    await db.execute(sql`UPDATE solinker_fingerprints SET config = ${JSON.stringify(withOs(row.config))}::jsonb WHERE id = ${row.id}`)
  }
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261130_100000_fingerprint_os' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`UPDATE solinker_fingerprints SET config = config - 'os'`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261129_110000_fingerprint_snapshots' WHERE id = 1`)
}
