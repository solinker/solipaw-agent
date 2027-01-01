import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { SessionCredential } from './session-manager'
const schema = z.strictObject({
  origin: z.string().url(),
  owner: z.string(),
  sessionId: z.string(),
  token: z.string(),
  nextToken: z.string().optional(),
  enrolling: z.boolean(),
})
export class SessionStore {
  private readonly filename: string
  private readonly keyFile: string
  constructor(private readonly directory: string) {
    this.filename = path.join(directory, 'a4f7.bin')
    this.keyFile = path.join(directory, 'b8e2.bin')
  }
  private async key(create = false): Promise<Buffer> {
    let key: Buffer
    try {
      key = await readFile(this.keyFile)
    } catch (error) {
      if (!create || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      try {
        await writeFile(this.keyFile, randomBytes(32), { mode: 0o600, flag: 'wx' })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
      key = await readFile(this.keyFile)
    }
    if (key.length !== 32) throw new Error('本地存储密钥无效')
    return key
  }
  async read(): Promise<SessionCredential | null> {
    try {
      let data: Buffer
      try {
        data = await readFile(this.filename)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        return null
      }
      // Binary layout: version (1), nonce (12), authentication tag (16), ciphertext.
      if (data[0] !== 1 || data.length <= 29) throw new Error('本地存储格式无效')
      const decipher = createDecipheriv('aes-256-gcm', await this.key(), data.subarray(1, 13))
      decipher.setAuthTag(data.subarray(13, 29))
      const plaintext = Buffer.concat([decipher.update(data.subarray(29)), decipher.final()])
      const credential = schema.parse(JSON.parse(plaintext.toString('utf8')))
      return credential
    } catch {
      throw new Error('无法读取本地登录凭证，已有数据未被覆盖')
    }
  }
  async write(value: SessionCredential | null) {
    if (!value) {
      await rm(this.filename, { force: true })
      return
    }
    const plaintext = JSON.stringify(schema.parse(value))
    await mkdir(this.directory, { recursive: true })
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', await this.key(true), nonce)
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const data = Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), encrypted])
    await writeFile(`${this.filename}.tmp`, data, { mode: 0o600 })
    await rename(`${this.filename}.tmp`, this.filename)
  }
}
