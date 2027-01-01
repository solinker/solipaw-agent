import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'

const desktopLoginIntentSchema = z.strictObject({
  /** registration：桌面端发起的邮箱注册；google：桌面端发起的 Google 登录；handoff：已登录的网页把会话交给桌面端。 */
  kind: z.enum(['registration', 'google', 'github', 'email', 'handoff']),
  origin: z.string().url(),
  verifier: z.string(),
  deviceToken: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  handoffId: z.uuid().optional(),
  handoffCode: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
  claimed: z.boolean().optional(),
})
export type DesktopLoginIntent = z.infer<typeof desktopLoginIntentSchema>

/**
 * 进行中的登录意图（verifier 与设备凭证）的加密落盘：AES-256-GCM，随机密钥单独存放，崩溃后可恢复。
 * 格式不符、解密成功但内容不合法时丢弃，不尝试兼容旧内容。
 */
export class DesktopLoginStore {
  private readonly filename: string
  private readonly keyfile: string
  constructor(private readonly directory: string) {
    this.filename = path.join(directory, 'desktop-login.bin')
    this.keyfile = path.join(directory, 'desktop-login-key.bin')
  }
  private async key(create = false) {
    if (create) {
      try {
        await writeFile(this.keyfile, randomBytes(32), { flag: 'wx', mode: 0o600 })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    const key = await readFile(this.keyfile)
    if (key.length !== 32) throw new Error('本地登录密钥无效')
    return key
  }
  async read(): Promise<DesktopLoginIntent | null> {
    let data: Buffer
    try {
      data = await readFile(this.filename)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
    if (data.length <= 29 || data[0] !== 2) {
      await this.write(null)
      return null
    }
    const cipher = createDecipheriv('aes-256-gcm', await this.key(), data.subarray(1, 13))
    cipher.setAuthTag(data.subarray(13, 29))
    const value: unknown = JSON.parse(
      Buffer.concat([cipher.update(data.subarray(29)), cipher.final()]).toString('utf8')
    )
    const parsed = desktopLoginIntentSchema.safeParse(value)
    if (!parsed.success) {
      await this.write(null)
      return null
    }
    return parsed.data
  }
  async write(value: DesktopLoginIntent | null) {
    if (!value) {
      await rm(this.filename, { force: true })
      return
    }
    await mkdir(this.directory, { recursive: true })
    const nonce = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', await this.key(true), nonce)
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(desktopLoginIntentSchema.parse(value)), 'utf8'),
      cipher.final(),
    ])
    await writeFile(
      this.filename + '.tmp',
      Buffer.concat([Buffer.from([2]), nonce, cipher.getAuthTag(), encrypted]),
      { mode: 0o600 }
    )
    await rename(this.filename + '.tmp', this.filename)
  }
}
