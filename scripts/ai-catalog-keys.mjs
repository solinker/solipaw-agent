import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const devPath = path.resolve(import.meta.dirname, '../.local-runtime/ai-catalog-dev')

function keys(directory, reuse) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = path.join(directory, 'signing.key')
  try {
    const { privateKey } = generateKeyPairSync('ed25519')
    writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), { mode: 0o600, flag: 'wx' })
  } catch (error) {
    if (!reuse || error.code !== 'EEXIST') throw error
  }
  const secret = readFileSync(file, 'utf8').trim()
  const key = createPrivateKey({ key: Buffer.from(secret, 'base64'), format: 'der', type: 'pkcs8' })
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64')
  writeFileSync(path.join(directory, 'public.key'), publicKey, { mode: 0o600, flag: reuse ? 'w' : 'wx' })
  return { secret, publicKey }
}

export function developmentCatalogKeys() {
  return keys(devPath, true)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('请指定保存新密钥的独立目录。')
  const directory = path.resolve(process.argv[2])
  keys(directory, false)
  console.log('已创建目录签名密钥和公钥，保存在 ' + directory)
}
