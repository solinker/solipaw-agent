import { developmentCatalogKeys } from '../../../scripts/ai-catalog-keys.mjs'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { developmentEnvironment } from '../../../scripts/setup-local.mjs'

const cloud = fileURLToPath(new URL('..', import.meta.url))
const read = (name) => {
  try {
    return readFileSync(path.join(cloud, name), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
}
// Same-origin checks compare against NEXT_PUBLIC_SERVER_URL, so the dev server must listen on its port.
const { NEXT_PUBLIC_SERVER_URL } = developmentEnvironment(
  ['.env', '.env.development', '.env.local', '.env.development.local'].map(read)
)
const port = (NEXT_PUBLIC_SERVER_URL && new URL(NEXT_PUBLIC_SERVER_URL).port) || process.env.PORT || '3000'
const next = createRequire(import.meta.url).resolve('next/dist/bin/next')
if (process.env.SOLIPAW_DEV_EXISTING_DATABASE !== '1')
  process.env.AI_CATALOG_SIGNING_KEY ||= developmentCatalogKeys().secret
const child = spawn(process.execPath, [next, 'dev', '-p', port], { cwd: cloud, stdio: 'inherit' })
child.once('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)))
