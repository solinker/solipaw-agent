import { z } from 'zod'

export const appearanceCookie = 'solipaw-appearance'
export const appearanceChannel = 'solipaw-appearance'
export const maxAppearanceCookieLength = 3500
export const maxAppearanceImportSize = 8 * 1024

/**
 * 内置主题：每个都有成对的浅色和深色色板（`palettes`）与默认强调色（`presetAccents`）。设置页按这里的顺序排：
 * 先中性（暖砂是默认），再按色相从暖到冷。
 */
export const appearancePresets = [
  { id: 'sand', label: '暖砂', kind: 'classic' },
  { id: 'graphite', label: '石墨', kind: 'classic' },
  { id: 'mono', label: '墨白', kind: 'classic' },
  { id: 'mocha', label: '可可', kind: 'classic' },
  { id: 'wheat', label: '麦田', kind: 'classic' },
  { id: 'rose', label: '樱粉', kind: 'classic' },
  { id: 'violet', label: '暮紫', kind: 'classic' },
  { id: 'midnight', label: '午夜', kind: 'classic' },
  { id: 'blue', label: '雾蓝', kind: 'classic' },
  { id: 'ocean', label: '海盐', kind: 'classic' },
  { id: 'celadon', label: '青瓷', kind: 'classic' },
  { id: 'forest', label: '森林', kind: 'classic' },
  { id: 'snowpaw', label: '初雪猫屋', kind: 'expressive', tag: '飘雪' },
  { id: 'sakura', label: '樱吹雪', kind: 'expressive', tag: '花瓣' },
  { id: 'autumn', label: '枫林茶室', kind: 'expressive', tag: '落叶' },
  { id: 'starfall', label: '星海天文台', kind: 'expressive', tag: '星轨' },
  { id: 'inkwash', label: '青绿山水', kind: 'expressive', tag: '水墨' },
  { id: 'cyber', label: '霓虹雨夜', kind: 'expressive', tag: '霓虹' },
  { id: 'manga', label: '电波漫格', kind: 'expressive', tag: '漫画' },
  { id: 'meadow', label: '像素森野', kind: 'expressive', tag: '像素' },
  { id: 'terminal', label: '极客终端', kind: 'expressive', tag: '终端' },
  { id: 'blueprint', label: '量子蓝图', kind: 'expressive', tag: '蓝图' },
  { id: 'bauhaus', label: '瑞士几何', kind: 'expressive', tag: '几何' },
  { id: 'obsidian', label: '黑曜鎏金', kind: 'expressive', tag: '鎏金' },
] as const
export type AppearancePresetId = (typeof appearancePresets)[number]['id']
export type ExpressiveAppearancePresetId = Extract<
  (typeof appearancePresets)[number],
  { kind: 'expressive' }
>['id']

const expressivePresetIds = new Set<AppearancePresetId>(
  appearancePresets.filter((item) => item.kind === 'expressive').map((item) => item.id)
)

export function isExpressivePreset(preset: AppearancePresetId): preset is ExpressiveAppearancePresetId {
  return expressivePresetIds.has(preset)
}

/** 强调色按色相排（设置页是一排色块），“主题默认”在最前、“中性”在最后。 */
export const appearanceAccents = [
  { id: 'preset', label: '主题默认', color: '#a9583e' },
  { id: 'coral', label: '珊瑚', color: '#cc785c' },
  { id: 'amber', label: '琥珀', color: '#b87919' },
  { id: 'green', label: '绿色', color: '#408252' },
  { id: 'teal', label: '青色', color: '#258c86' },
  { id: 'blue', label: '蓝色', color: '#3478c8' },
  { id: 'indigo', label: '靛蓝', color: '#6468e8' },
  { id: 'violet', label: '紫色', color: '#8163ba' },
  { id: 'rose', label: '玫红', color: '#d4577c' },
  { id: 'neutral', label: '中性', color: '#6c6a64' },
] as const
export type AppearanceAccentId = (typeof appearanceAccents)[number]['id']

const ids = <Id extends string>(items: readonly { id: Id }[]) =>
  items.map((item) => item.id) as [Id, ...Id[]]

const hexColor = z
  .string()
  .length(7)
  .regex(/^#[\da-f]{6}$/i)
  .transform((value) => value.toLowerCase())
const customColorsSchema = z
  .object({
    background: hexColor.optional(),
    foreground: hexColor.optional(),
    accent: hexColor.optional(),
  })
  .strict()

export const appearanceSchema = z
  .object({
    version: z.literal(1),
    mode: z.enum(['system', 'light', 'dark']).default('system'),
    preset: z.enum(ids<AppearancePresetId>(appearancePresets)).default('sand'),
    accent: z.enum(ids<AppearanceAccentId>(appearanceAccents)).default('preset'),
    uiFont: z.enum(['inter', 'system']).default('inter'),
    contentFont: z.enum(['inherit', 'system', 'serif']).default('inherit'),
    codeFont: z.enum(['system', 'mono']).default('system'),
    uiFontSize: z.number().int().min(12).max(18).default(14),
    contentFontSize: z.number().int().min(12).max(22).default(14),
    codeFontSize: z.number().int().min(11).max(20).default(14),
    radius: z.enum(['compact', 'standard', 'soft']).default('standard'),
    motion: z.enum(['system', 'reduce']).default('system'),
    custom: z
      .object({
        light: customColorsSchema.optional(),
        dark: customColorsSchema.optional(),
      })
      .strict()
      .default({}),
  })
  .strict()

export type AppearancePreferences = z.infer<typeof appearanceSchema>
export type AppearanceMode = 'light' | 'dark'
export type AppearancePatch = Partial<AppearancePreferences>
type AppearanceTokens = Record<`--${string}`, string>
type AppearanceColorIssue = {
  mode: AppearanceMode
  field: 'background' | 'foreground' | 'accent'
  message: string
  ratio?: number
}

export const defaultAppearancePreferences: AppearancePreferences = appearanceSchema.parse({
  version: 1,
})

type Palette = {
  background: string
  foreground: string
  muted: string
  secondary: string
  border: string
  sidebar: string
}

const palettes: Record<AppearancePresetId, Record<AppearanceMode, Palette>> = {
  sand: {
    light: {
      background: '#faf9f5',
      foreground: '#141413',
      muted: '#f5f0e8',
      secondary: '#efe9de',
      border: '#e6dfd8',
      sidebar: '#f5f0e8',
    },
    dark: {
      background: '#181715',
      foreground: '#faf9f5',
      muted: '#252320',
      secondary: '#252320',
      border: '#393631',
      sidebar: '#1f1e1b',
    },
  },
  graphite: {
    light: {
      background: '#fafafa',
      foreground: '#18181b',
      muted: '#f4f4f5',
      secondary: '#e4e4e7',
      border: '#d4d4d8',
      sidebar: '#f4f4f5',
    },
    dark: {
      background: '#171719',
      foreground: '#fafafa',
      muted: '#27272a',
      secondary: '#2b2b2f',
      border: '#3f3f46',
      sidebar: '#202023',
    },
  },
  mono: {
    light: {
      background: '#ffffff',
      foreground: '#0a0a0a',
      muted: '#f5f5f5',
      secondary: '#ececec',
      border: '#e0e0e0',
      sidebar: '#f6f6f6',
    },
    dark: {
      background: '#000000',
      foreground: '#f5f5f5',
      muted: '#151515',
      secondary: '#1b1b1b',
      border: '#2e2e2e',
      sidebar: '#0d0d0d',
    },
  },
  mocha: {
    light: {
      background: '#faf6f2',
      foreground: '#2a1f19',
      muted: '#f2ebe4',
      secondary: '#eae0d6',
      border: '#dccfc2',
      sidebar: '#f3ece5',
    },
    dark: {
      background: '#191411',
      foreground: '#f7eee8',
      muted: '#261e19',
      secondary: '#2b221c',
      border: '#45372e',
      sidebar: '#201915',
    },
  },
  wheat: {
    light: {
      background: '#fcf9f0',
      foreground: '#2b2412',
      muted: '#f5efdd',
      secondary: '#eee5cb',
      border: '#e0d4b2',
      sidebar: '#f6f0df',
    },
    dark: {
      background: '#18150d',
      foreground: '#f8f2df',
      muted: '#252014',
      secondary: '#2a2417',
      border: '#463d26',
      sidebar: '#1f1b11',
    },
  },
  rose: {
    light: {
      background: '#fdf7f8',
      foreground: '#35202a',
      muted: '#f8ecef',
      secondary: '#f2e1e6',
      border: '#e8ced6',
      sidebar: '#f9eef1',
    },
    dark: {
      background: '#1d1317',
      foreground: '#fbeef2',
      muted: '#2a1c22',
      secondary: '#302027',
      border: '#4d353f',
      sidebar: '#24181d',
    },
  },
  violet: {
    light: {
      background: '#f9f6fc',
      foreground: '#2a2034',
      muted: '#f0eaf6',
      secondary: '#e9e1f2',
      border: '#d9cce5',
      sidebar: '#f1edf7',
    },
    dark: {
      background: '#211a29',
      foreground: '#f6effb',
      muted: '#31273c',
      secondary: '#342940',
      border: '#4e3d5e',
      sidebar: '#2a2134',
    },
  },
  midnight: {
    light: {
      background: '#f7f8fd',
      foreground: '#191c3a',
      muted: '#edeffa',
      secondary: '#e3e6f7',
      border: '#d0d5ef',
      sidebar: '#eff1fb',
    },
    dark: {
      background: '#0d1020',
      foreground: '#eceefd',
      muted: '#181c33',
      secondary: '#1c213c',
      border: '#30365c',
      sidebar: '#12162a',
    },
  },
  blue: {
    light: {
      background: '#f5f8fc',
      foreground: '#182337',
      muted: '#eaf0f8',
      secondary: '#e1e9f4',
      border: '#ccd8e7',
      sidebar: '#ecf1f8',
    },
    dark: {
      background: '#141c29',
      foreground: '#edf3fc',
      muted: '#202c3d',
      secondary: '#222e43',
      border: '#37485e',
      sidebar: '#1b2535',
    },
  },
  ocean: {
    light: {
      background: '#f2f9fa',
      foreground: '#0f2a33',
      muted: '#e3f1f4',
      secondary: '#d8ebf0',
      border: '#c1dce4',
      sidebar: '#e7f3f6',
    },
    dark: {
      background: '#0a181d',
      foreground: '#e8f6fa',
      muted: '#13252c',
      secondary: '#172b33',
      border: '#2a4752',
      sidebar: '#0f1f25',
    },
  },
  celadon: {
    light: {
      background: '#f4f9f7',
      foreground: '#13302a',
      muted: '#e8f2ee',
      secondary: '#dcebe4',
      border: '#c6ddd3',
      sidebar: '#eaf4f0',
    },
    dark: {
      background: '#0d1b18',
      foreground: '#e9f7f2',
      muted: '#162824',
      secondary: '#1a2e2a',
      border: '#2d4b44',
      sidebar: '#12221f',
    },
  },
  forest: {
    light: {
      background: '#f5f9f4',
      foreground: '#1b2b20',
      muted: '#eaf1e8',
      secondary: '#dfeadc',
      border: '#cbdac6',
      sidebar: '#edf3ea',
    },
    dark: {
      background: '#172019',
      foreground: '#eff7ec',
      muted: '#212e25',
      secondary: '#243128',
      border: '#3d5041',
      sidebar: '#1e2a21',
    },
  },
  snowpaw: {
    light: {
      background: '#f6fbff',
      foreground: '#172536',
      muted: '#eaf3fa',
      secondary: '#dfecf7',
      border: '#c8dced',
      sidebar: '#edf5fc',
    },
    dark: {
      background: '#0f1726',
      foreground: '#eef5ff',
      muted: '#182338',
      secondary: '#1c2940',
      border: '#314466',
      sidebar: '#131d30',
    },
  },
  sakura: {
    light: {
      background: '#fff6f9',
      foreground: '#341a27',
      muted: '#fae9f0',
      secondary: '#f5dce6',
      border: '#ebc7d6',
      sidebar: '#fceef4',
    },
    dark: {
      background: '#191224',
      foreground: '#fdf0f6',
      muted: '#241a33',
      secondary: '#291e3a',
      border: '#483563',
      sidebar: '#1f162d',
    },
  },
  manga: {
    light: {
      background: '#fffbf0',
      foreground: '#16161c',
      muted: '#f5eedc',
      secondary: '#ece2c8',
      border: '#363646',
      sidebar: '#faf2de',
    },
    dark: {
      background: '#110e1c',
      foreground: '#f7f5ff',
      muted: '#1b162d',
      secondary: '#211b36',
      border: '#534185',
      sidebar: '#151124',
    },
  },
  meadow: {
    light: {
      background: '#f6fae8',
      foreground: '#1c2b19',
      muted: '#e9f2d5',
      secondary: '#dce9c1',
      border: '#bfd29f',
      sidebar: '#edf5dc',
    },
    dark: {
      background: '#0f1c16',
      foreground: '#eef8ea',
      muted: '#182a21',
      secondary: '#1c3227',
      border: '#345745',
      sidebar: '#13231b',
    },
  },
  autumn: {
    light: {
      background: '#fdf8f2',
      foreground: '#2d1b12',
      muted: '#f6eadc',
      secondary: '#eedcc8',
      border: '#e2c8ad',
      sidebar: '#f8eee2',
    },
    dark: {
      background: '#1b120e',
      foreground: '#fbf1e7',
      muted: '#281b15',
      secondary: '#302019',
      border: '#52382b',
      sidebar: '#221711',
    },
  },
  starfall: {
    light: {
      background: '#f8f7fd',
      foreground: '#1a1d36',
      muted: '#eceaf7',
      secondary: '#e2dff2',
      border: '#cfcbe6',
      sidebar: '#f1effa',
    },
    dark: {
      background: '#0f1126',
      foreground: '#eef0ff',
      muted: '#181b38',
      secondary: '#1e2245',
      border: '#373d70',
      sidebar: '#141730',
    },
  },
  inkwash: {
    light: {
      background: '#f6f8f4',
      foreground: '#182622',
      muted: '#eaf0e9',
      secondary: '#dfe8de',
      border: '#c5d6c7',
      sidebar: '#eef3ec',
    },
    dark: {
      background: '#0d1615',
      foreground: '#ebf5f1',
      muted: '#162321',
      secondary: '#1a2a27',
      border: '#2d4a44',
      sidebar: '#111d1b',
    },
  },
  cyber: {
    light: {
      background: '#f3fafb',
      foreground: '#0e222b',
      muted: '#e4f2f5',
      secondary: '#d6eaef',
      border: '#b8dae3',
      sidebar: '#e9f5f8',
    },
    dark: {
      background: '#0a111a',
      foreground: '#eaf8fc',
      muted: '#121e2d',
      secondary: '#162436',
      border: '#25415e',
      sidebar: '#0e1724',
    },
  },
  terminal: {
    light: {
      background: '#f7faf7',
      foreground: '#09140d',
      muted: '#eaf3ec',
      secondary: '#dceae0',
      border: '#99bfa5',
      sidebar: '#eef5f0',
    },
    dark: {
      background: '#050a07',
      foreground: '#e3ffec',
      muted: '#0c1710',
      secondary: '#122118',
      border: '#1f5c39',
      sidebar: '#08110c',
    },
  },
  blueprint: {
    light: {
      background: '#f4f8ff',
      foreground: '#071b3d',
      muted: '#e5effd',
      secondary: '#d6e5fb',
      border: '#9cbbe8',
      sidebar: '#ebf2fe',
    },
    dark: {
      background: '#06142e',
      foreground: '#f0f7ff',
      muted: '#0a1a38',
      secondary: '#0d2042',
      border: '#27569e',
      sidebar: '#081733',
    },
  },
  bauhaus: {
    light: {
      background: '#fdfcf8',
      foreground: '#0a0a0a',
      muted: '#f2f0e6',
      secondary: '#e7e4d6',
      border: '#181818',
      sidebar: '#f6f4ec',
    },
    dark: {
      background: '#0c0c0e',
      foreground: '#ffffff',
      muted: '#16161a',
      secondary: '#1e1e24',
      border: '#4d4d59',
      sidebar: '#111114',
    },
  },
  obsidian: {
    light: {
      background: '#fbfaf7',
      foreground: '#0e0d0b',
      muted: '#f1eee6',
      secondary: '#e8e3d6',
      border: '#cbbd9f',
      sidebar: '#f5f2eb',
    },
    dark: {
      background: '#09090b',
      foreground: '#fff9eb',
      muted: '#141316',
      secondary: '#1c1a1d',
      border: '#4f3f21',
      sidebar: '#0f0e11',
    },
  },
}

/**
 * 主题默认的强调色。深色模式下按钮底要和卡片、侧栏等常驻表面拉开 3∶1，同时白字够 4.5∶1，所以石墨、墨白深色另配一种灰，
 * 几个深色色板的 muted/secondary 也压得够暗（见 `whiteTextFill`）。
 */
const presetAccents: Record<AppearancePresetId, string | Record<AppearanceMode, string>> = {
  sand: '#cc785c',
  graphite: { light: '#6c6a64', dark: '#77756f' },
  mono: { light: '#171717', dark: '#8a8a8a' },
  mocha: '#9a6a45',
  wheat: '#b8860b',
  rose: '#d4577c',
  violet: '#8a6bc6',
  midnight: '#6468e8',
  blue: '#3478c8',
  ocean: '#0f8aa8',
  celadon: '#2a8a74',
  forest: '#448a57',
  snowpaw: { light: '#c94f62', dark: '#d66853' },
  sakura: '#d14b7a',
  autumn: { light: '#c24c28', dark: '#cf5b34' },
  starfall: { light: '#5654be', dark: '#6d6be0' },
  inkwash: { light: '#1f7a68', dark: '#278f7a' },
  cyber: { light: '#0b7d94', dark: '#118ea8' },
  manga: { light: '#d63649', dark: '#d83b8a' },
  meadow: { light: '#2f854d', dark: '#399159' },
  terminal: { light: '#007a3d', dark: '#008744' },
  blueprint: { light: '#0052cc', dark: '#1c6be8' },
  bauhaus: { light: '#d9261c', dark: '#d63626' },
  obsidian: { light: '#a66300', dark: '#b36d00' },
}

function presetAccent(preset: AppearancePresetId, mode: AppearanceMode): string {
  const accent = presetAccents[preset]
  return typeof accent === 'string' ? accent : accent[mode]
}

function channels(color: string): number[] {
  const value = Number.parseInt(color.slice(1), 16)
  return [value >>> 16, (value >>> 8) & 255, value & 255]
}

// Six-digit HEX and rounded mixes have only 256 possible channel values.
// This bounded lookup preserves the formula while avoiding repeated powers.
const linearChannels = Array.from({ length: 256 }, (_, value) => {
  const channel = value / 255
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
})

function channelsLuminance([r, g, b]: number[]): number {
  return linearChannels[r] * 0.2126 + linearChannels[g] * 0.7152 + linearChannels[b] * 0.0722
}

function luminance(color: string): number {
  return channelsLuminance(channels(color))
}

function luminanceContrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export function contrastRatio(a: string, b: string): number {
  return luminanceContrast(luminance(a), luminance(b))
}

function hexFromChannels(color: number[]): string {
  return `#${color.map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

function mixChannels(a: number[], b: number[], amount: number): number[] {
  return a.map((value, index) => Math.round(value * (1 - amount) + b[index] * amount))
}

function mix(a: string, b: string, amount: number): string {
  return hexFromChannels(mixChannels(channels(a), channels(b), amount))
}

function minimumContrast(colorLuminance: number, surfaceLuminances: number[]): number {
  let minimum = Infinity
  for (const surface of surfaceLuminances)
    minimum = Math.min(minimum, luminanceContrast(colorLuminance, surface))
  return minimum
}

// Keep the selected hue where possible, then adjust luminance against every surface
// that actually hosts this color. Button text and links have separate contracts.
function readableColor(color: string, surfaceLuminances: number[], minimum = 4.5): string {
  const source = channels(color)
  if (minimumContrast(channelsLuminance(source), surfaceLuminances) >= minimum) return color
  const target =
    minimumContrast(0, surfaceLuminances) > minimumContrast(1, surfaceLuminances)
      ? '#000000'
      : '#ffffff'
  const targetChannels = channels(target)
  for (let step = 1; step <= 100; step++) {
    const candidate = mixChannels(source, targetChannels, step / 100)
    if (minimumContrast(channelsLuminance(candidate), surfaceLuminances) >= minimum)
      return hexFromChannels(candidate)
  }
  return target
}

function readableSurface(background: string, foreground: string, amount: number): string {
  const surface = mix(background, foreground, amount)
  return contrastRatio(foreground, surface) >= 4.5 ? surface : background
}

function readableStatusSurface(
  background: string,
  foreground: string,
  text: string,
  maximumTint: number
): string {
  const backgroundChannels = channels(background)
  const textChannels = channels(text)
  const textLuminance = channelsLuminance(textChannels)
  const foregroundLuminance = luminance(foreground)
  for (let percent = Math.round(maximumTint * 100); percent >= 0; percent--) {
    const surface = mixChannels(backgroundChannels, textChannels, percent / 100)
    const surfaceLuminance = channelsLuminance(surface)
    if (
      luminanceContrast(textLuminance, surfaceLuminance) >= 4.5 &&
      luminanceContrast(foregroundLuminance, surfaceLuminance) >= 4.5
    )
      return hexFromChannels(surface)
  }
  return background
}

function contrastForeground(background: string): string {
  return contrastRatio(background, '#ffffff') >= 4.5 ? '#ffffff' : '#000000'
}

// White text is the house style for solid buttons, so darken the accent only as far as white
// needs to reach 4.5:1 (same hue). That is only allowed while the fill still stands out from
// the surfaces a button rests on; otherwise null, and the caller falls back to the accent as is.
function whiteTextFill(color: string, surfaceLuminances: number[]): string | null {
  const source = channels(color)
  const black = channels('#000000')
  for (let step = 0; step <= 100; step++) {
    const candidate = hexFromChannels(mixChannels(source, black, step / 100))
    if (contrastRatio(candidate, '#ffffff') < 4.5) continue
    return minimumContrast(luminance(candidate), surfaceLuminances) >= 3 ? candidate : null
  }
  return null
}

export function resolveAppearanceMode(
  mode: AppearancePreferences['mode'],
  systemDark: boolean
): AppearanceMode {
  return mode === 'system' ? (systemDark ? 'dark' : 'light') : mode
}

const systemFont =
  "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"
const systemMono =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace"

/** 每个字体选项的字体栈；设置页的下拉选项也用它把每一项显示成自己的字体。 */
export const appearanceFontStacks = {
  uiFont: {
    inter: "var(--font-body, Inter), 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
    system: systemFont,
  },
  contentFont: {
    inherit: 'var(--ui-font-family)',
    system: systemFont,
    serif: "var(--font-editorial, Georgia), 'Songti SC', 'Noto Serif CJK SC', Georgia, serif",
  },
  codeFont: {
    system: systemMono,
    mono: "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace",
  },
} as const satisfies {
  [Key in 'uiFont' | 'contentFont' | 'codeFont']: Record<AppearancePreferences[Key], string>
}

export function getAppearanceTokens(
  preferences: AppearancePreferences,
  mode: AppearanceMode
): AppearanceTokens {
  const base = palettes[preferences.preset][mode]
  const custom = preferences.custom[mode] ?? {}
  const background = custom.background ?? base.background
  const foreground = custom.foreground ?? base.foreground
  const customSurface = Boolean(custom.background || custom.foreground)
  const muted = customSurface ? readableSurface(background, foreground, 0.045) : base.muted
  const secondary = customSurface ? readableSurface(background, foreground, 0.07) : base.secondary
  const sidebar = customSurface ? readableSurface(background, foreground, 0.035) : base.sidebar
  const card = mode === 'dark' ? muted : background
  const border = customSurface ? mix(background, foreground, 0.2) : base.border
  const secondaryHover = readableSurface(secondary, foreground, 0.05)
  const mutedHover = readableSurface(muted, foreground, 0.05)
  const inputBackground = mode === 'dark' ? readableSurface(card, foreground, 0.025) : card
  const inputHover = readableSurface(inputBackground, foreground, 0.05)
  const surfaceLuminances = [
    background,
    muted,
    secondary,
    sidebar,
    card,
    secondaryHover,
    mutedHover,
    inputBackground,
    inputHover,
  ].map(luminance)
  const chosenAccent =
    custom.accent ??
    (preferences.accent === 'preset'
      ? presetAccent(preferences.preset, mode)
      : appearanceAccents.find((accent) => accent.id === preferences.accent)!.color)
  const buttonAccent = chosenAccent === '#cc785c' ? '#a9583e' : chosenAccent
  // A button rests on the page, cards, panels and the sidebar. Input fields and hover tints are
  // not places it lives, and a 3:1 fill against those would leave no room between that and the
  // 4.5:1 white text needs. Pressed states only have to keep clear of the page itself.
  const restingSurfaceLuminances = [background, muted, secondary, sidebar, card].map(luminance)
  const whiteFill = whiteTextFill(buttonAccent, restingSurfaceLuminances)
  const stateSurfaceLuminances = whiteFill ? [luminance(background)] : surfaceLuminances
  const primary = whiteFill ?? readableColor(buttonAccent, surfaceLuminances, 3)
  const primaryForeground = whiteFill ? '#ffffff' : contrastForeground(primary)
  const activeTarget = primaryForeground === '#ffffff' ? '#000000' : '#ffffff'
  const primaryHover = readableColor(mix(primary, activeTarget, 0.08), stateSurfaceLuminances, 3)
  const primaryActive = readableColor(mix(primary, activeTarget, 0.16), stateSurfaceLuminances, 3)
  const link = readableColor(chosenAccent, surfaceLuminances)
  // 暖砂保留品牌原色。尾尖和加载指示只画在启动背景上，深底时提亮同一强调色。
  const sand = preferences.preset === 'sand'
  const launchInk = sand && !customSurface ? (mode === 'dark' ? '#faf5eb' : '#302420') : foreground
  const launchAccent =
    sand && preferences.accent === 'preset' && !custom.accent
      ? mode === 'dark' ? '#ff824c' : '#d96b42'
      : chosenAccent
  const mutedForeground = readableColor(mix(foreground, background, 0.35), surfaceLuminances)
  const status = (color: string) => readableColor(color, surfaceLuminances)
  const success = status('#398450'),
    warning = status('#aa721a'),
    info = status('#387ec6')
  const destructive = status('#c64545')
  const uiFont = appearanceFontStacks.uiFont[preferences.uiFont]
  const contentFont = appearanceFontStacks.contentFont[preferences.contentFont]
  const tokens: AppearanceTokens = {
    '--background': background,
    '--foreground': foreground,
    '--card': card,
    '--card-foreground': foreground,
    '--popover': card,
    '--popover-foreground': foreground,
    '--primary': primary,
    '--primary-foreground': primaryForeground,
    '--primary-hover': primaryHover,
    '--primary-active': primaryActive,
    '--brand': chosenAccent,
    '--launch-ink': launchInk,
    '--launch-accent': readableColor(launchAccent, [luminance(background)], mode === 'dark' ? 6 : 3),
    '--link': link,
    '--link-hover': readableColor(mix(link, foreground, 0.12), surfaceLuminances),
    '--secondary': secondary,
    '--secondary-hover': secondaryHover,
    '--secondary-foreground': foreground,
    '--muted': muted,
    '--muted-hover': mutedHover,
    '--muted-foreground': mutedForeground,
    '--accent': secondary,
    '--accent-foreground': foreground,
    '--destructive': destructive,
    '--border': border,
    '--input': border,
    '--input-background': inputBackground,
    '--input-hover': inputHover,
    '--ring': link,
    '--sidebar': sidebar,
    '--sidebar-foreground': foreground,
    '--sidebar-primary': primary,
    '--sidebar-primary-foreground': primaryForeground,
    '--sidebar-accent': secondary,
    '--sidebar-accent-foreground': foreground,
    '--sidebar-border': border,
    '--sidebar-ring': link,
    '--chart-1': readableColor(chosenAccent, surfaceLuminances, 3),
    '--chart-2': status('#258c86'),
    '--chart-3': warning,
    '--chart-4': status('#8163ba'),
    '--chart-5': status('#387ec6'),
    '--success': success,
    '--warning': warning,
    '--info': info,
    '--destructive-foreground': contrastForeground(destructive),
    '--success-foreground': contrastForeground(success),
    '--warning-foreground': contrastForeground(warning),
    '--info-foreground': contrastForeground(info),
    '--destructive-muted': readableStatusSurface(background, foreground, destructive, 0.1),
    '--destructive-hover': readableStatusSurface(background, foreground, destructive, 0.2),
    '--destructive-active': readableStatusSurface(background, foreground, destructive, 0.3),
    '--success-muted': readableStatusSurface(background, foreground, success, 0.1),
    '--warning-muted': readableStatusSurface(background, foreground, warning, 0.1),
    '--info-muted': readableStatusSurface(background, foreground, info, 0.1),
    '--surface-dark': palettes[preferences.preset].dark.background,
    '--on-dark': palettes[preferences.preset].dark.foreground,
    '--on-dark-soft': readableColor('#a09d96', [
      luminance(palettes[preferences.preset].dark.background),
    ]),
    '--accent-teal': status('#258c86'),
    '--accent-amber': warning,
    '--ui-font-family': uiFont,
    '--content-font-family': contentFont,
    '--code-font-family': appearanceFontStacks.codeFont[preferences.codeFont],
    '--ui-font-size': `${preferences.uiFontSize}px`,
    '--content-font-size': `${preferences.contentFontSize}px`,
    '--code-font-size': `${preferences.codeFontSize}px`,
    '--radius': { compact: '0.375rem', standard: '0.5rem', soft: '0.75rem' }[preferences.radius],
    '--code-background': muted,
    '--code-foreground': foreground,
  }
  const codeSurfaceLuminances = [luminance(muted)]
  for (const [name, color] of Object.entries({
    comment: mutedForeground,
    keyword: '#8163ba',
    string: '#25834c',
    number: '#b87919',
    function: '#387ec6',
    type: '#258c86',
    punctuation: foreground,
  })) {
    tokens[`--code-${name}`] = readableColor(color, codeSurfaceLuminances)
  }
  return tokens
}

export function validateCustomColors(preferences: AppearancePreferences): {
  valid: boolean
  errors: AppearanceColorIssue[]
} {
  const errors: AppearanceColorIssue[] = []
  for (const mode of ['light', 'dark'] as const) {
    const custom = preferences.custom[mode]
    if (!custom || !Object.keys(custom).length) continue
    const colors = customColorsSchema.safeParse(custom)
    if (!colors.success) {
      errors.push({ mode, field: 'background', message: '颜色需使用六位十六进制格式。' })
      continue
    }
    const base = palettes[preferences.preset][mode]
    const ratio = contrastRatio(
      custom.background ?? base.background,
      custom.foreground ?? base.foreground
    )
    if (ratio < 4.5)
      errors.push({
        mode,
        field: 'foreground',
        message: '背景与前景的对比度需至少为 4.5∶1。',
        ratio,
      })
  }
  return { valid: errors.length === 0, errors }
}

function parseInput(input: unknown, maximumLength = maxAppearanceCookieLength): unknown {
  if (typeof input !== 'string') return input
  if (input.length > maximumLength) throw new Error('主题文件过大。')
  return JSON.parse(input.startsWith('%') ? decodeURIComponent(input) : input)
}

export function parseAppearancePreferencesResult(input?: unknown): {
  preferences: AppearancePreferences
  valid: boolean
} {
  try {
    const result = appearanceSchema.safeParse(parseInput(input))
    if (result.success && validateCustomColors(result.data).valid)
      return { preferences: result.data, valid: true }
  } catch {
    /* Corrupt or unsupported device cookies use the supported default. */
  }
  return { preferences: structuredClone(defaultAppearancePreferences), valid: input === undefined }
}

export function parseAppearancePreferences(input?: unknown): AppearancePreferences {
  return parseAppearancePreferencesResult(input).preferences
}

export function importAppearance(text: string): AppearancePreferences {
  if (new TextEncoder().encode(text).byteLength > maxAppearanceImportSize)
    throw new Error('主题文件过大。')
  let input: unknown
  try {
    input = parseInput(text, maxAppearanceImportSize)
  } catch {
    throw new Error('无法读取主题，请选择有效的主题 JSON 文件。')
  }
  if (typeof input !== 'object' || input === null || !('version' in input) || input.version !== 1)
    throw new Error('不支持此主题版本。')
  const result = appearanceSchema.safeParse(input)
  if (!result.success) throw new Error('主题包含无效或不支持的设置。')
  const validation = validateCustomColors(result.data)
  if (!validation.valid) throw new Error(validation.errors[0].message)
  if (encodeURIComponent(JSON.stringify(result.data)).length > maxAppearanceCookieLength)
    throw new Error('主题文件过大。')
  return result.data
}

export function exportAppearance(preferences: AppearancePreferences): string {
  return JSON.stringify(appearanceSchema.parse(preferences), null, 2)
}

export function getAppearanceCookieValue(cookie: string): string | undefined {
  return cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${appearanceCookie}=`))
    ?.slice(appearanceCookie.length + 1)
}

export function getAppearanceBootstrap(preferences: AppearancePreferences): string {
  // Only validated preferences and generated values enter the script; never the raw cookie.
  const valid = parseAppearancePreferences(preferences)
  const data = JSON.stringify({
    mode: valid.mode,
    preset: valid.preset,
    motion: valid.motion,
    light: getAppearanceTokens(valid, 'light'),
    dark: getAppearanceTokens(valid, 'dark'),
  })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  return `(function(){var a=${data};var r=document.documentElement;var m=a.mode==='system'?(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):a.mode;r.classList.toggle('dark',m==='dark');r.dataset.appearanceMode=m;r.dataset.appearancePreset=a.preset;r.dataset.appearanceMotion=a.motion;r.style.colorScheme=m;Object.entries(a[m]).forEach(function(t){r.style.setProperty(t[0],t[1])})})()`
}
