import { appearanceSchema, defaultAppearancePreferences, type AppearancePreferences } from '@solipaw/contracts/appearance-preferences'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { appearanceModes } from '@solipaw/api/desktop/bridge'

const fileSchema = z.discriminatedUnion('version', [
  z.strictObject({ version: z.literal(2), mode: z.enum(appearanceModes) }),
  z.strictObject({ version: z.literal(3), preferences: appearanceSchema }),
])
export const APPEARANCE_FILENAME = 'appearance.json'

export class AppearanceStore {
  private readonly filename: string
  constructor(private readonly directory: string) {
    this.filename = path.join(directory, APPEARANCE_FILENAME)
  }
  async read(): Promise<AppearancePreferences | null> {
    try {
      const contents = await readFile(this.filename, 'utf8')
      if (contents.length > 64 * 1024) return null
      const stored = fileSchema.parse(JSON.parse(contents))
      return stored.version === 3 ? stored.preferences : { ...defaultAppearancePreferences, mode: stored.mode }
    } catch {
      // 外观只是显示偏好，损坏时回到跟随系统。
      return null
    }
  }
  async write(preferences: AppearancePreferences): Promise<void> {
    await mkdir(this.directory, { recursive: true })
    await writeFile(`${this.filename}.tmp`, JSON.stringify({ version: 3, preferences }), { mode: 0o600 })
    await rename(`${this.filename}.tmp`, this.filename)
  }
}
