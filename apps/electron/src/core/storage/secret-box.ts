import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { SecretSlot } from './repositories'

const VERSION = 1

/** AES-256-GCM；附加数据绑定到槽位，密文不能被挪到另一个槽位下解密。 */
export class SecretBox {
  private readonly key: Buffer
  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error('本地密钥长度无效')
    this.key = Buffer.from(key)
  }
  static fromBase64(value: string) {
    return new SecretBox(Buffer.from(value, 'base64'))
  }
  private aad(slot: SecretSlot) {
    return Buffer.from(`solipaw-secret:v${VERSION}\0${slot.scope}\0${slot.owner}\0${slot.name}`, 'utf8')
  }
  seal(slot: SecretSlot, plaintext: string): Buffer {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce)
    cipher.setAAD(this.aad(slot))
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    return Buffer.concat([Buffer.from([VERSION]), nonce, cipher.getAuthTag(), encrypted])
  }
  open(slot: SecretSlot, sealed: Buffer): string {
    if (sealed.length < 29 || sealed[0] !== VERSION) throw new Error('密文格式无效')
    const decipher = createDecipheriv('aes-256-gcm', this.key, sealed.subarray(1, 13))
    decipher.setAAD(this.aad(slot))
    decipher.setAuthTag(sealed.subarray(13, 29))
    return Buffer.concat([decipher.update(sealed.subarray(29)), decipher.final()]).toString('utf8')
  }
}
