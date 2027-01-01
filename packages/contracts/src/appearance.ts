import { z } from 'zod'

export const APPEARANCE_CAPABILITY = 'appearance.v1' as const
export const appearanceModeSchema = z.enum(['system', 'light', 'dark'])
export const appearanceHexColorSchema = z
  .string()
  .length(7)
  .regex(/^#[0-9a-fA-F]{6}$/)

// Derived display values only. CSS, fonts supplied by the page and remote resources
// cannot cross this bridge; Main keeps its own allowed font stacks.
export const desktopAppearancePaletteSchema = z.strictObject({
  /** Native window surface; shell clients use the outer surface surrounding page content. */
  background: appearanceHexColorSchema,
  foreground: appearanceHexColorSchema,
  card: appearanceHexColorSchema,
  primary: appearanceHexColorSchema,
  primaryForeground: appearanceHexColorSchema,
  mutedForeground: appearanceHexColorSchema,
  border: appearanceHexColorSchema,
})
export const desktopAppearanceSchema = z.strictObject({
  mode: appearanceModeSchema,
  palettes: z.strictObject({
    light: desktopAppearancePaletteSchema,
    dark: desktopAppearancePaletteSchema,
  }),
  uiFont: z.enum(['inter', 'system']),
  uiFontSize: z.number().int().min(12).max(18),
})
export type DesktopAppearancePalette = z.infer<typeof desktopAppearancePaletteSchema>
export type DesktopAppearance = z.infer<typeof desktopAppearanceSchema>
export const desktopAppearanceSyncOptionsSchema = z.strictObject({ persist: z.boolean() })
export type DesktopAppearanceSyncOptions = z.infer<typeof desktopAppearanceSyncOptionsSchema>
export interface DesktopAppearanceBridge {
  set(appearance: DesktopAppearance, options?: DesktopAppearanceSyncOptions): Promise<void>
}
