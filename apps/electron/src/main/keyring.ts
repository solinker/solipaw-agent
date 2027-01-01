import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plaintext: string): Buffer
  decryptString(encrypted: Buffer): string
  getSelectedStorageBackend?(): string
}

export const LOCAL_KEY_FILENAME = 'local-key.bin'

/**
 * 本机凭据（连接器、本机 API 令牌、浏览器连接的 API Key）使用一把本地 256 位密钥；密钥本身由 Electron safeStorage（macOS 钥匙串、
 * Windows DPAPI）加密后保存。系统加密不可用时返回 null，core 关闭本机凭据功能，不降级为明文。
 * 已有密钥文件无法解密时报错并保留文件，不生成新密钥覆盖它。
 */
export async function loadLocalKey(directory: string, safeStorage: SafeStorageLike, platform = process.platform): Promise<string | null> {
  if (!safeStorage.isEncryptionAvailable()) return null
  if (platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') return null
  const file = path.join(directory, LOCAL_KEY_FILENAME)
  let existing: Buffer | undefined
  try {
    existing = await readFile(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  if (existing) {
    const key = Buffer.from(safeStorage.decryptString(existing), 'base64')
    if (key.length !== 32) throw new Error('本地密钥文件无效')
    return key.toString('base64')
  }
  const key = randomBytes(32).toString('base64')
  await mkdir(directory, { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  await writeFile(temporary, safeStorage.encryptString(key), { mode: 0o600 })
  await rename(temporary, file)
  return key
}
