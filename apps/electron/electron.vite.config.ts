import { createPublicKey } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import { resolve } from 'node:path'
import { desktopBrand } from './src/shared/brand'
import { parseServerOrigin } from './src/main/security'

/** 生产包的 renderer 只加载本地脚本；开发服务器需要内联的 React Refresh 前导，所以只在构建时注入。 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join('; ')
const contentSecurityPolicy = (): Plugin => ({
  name: 'solipaw-csp',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }],
})

export default defineConfig(({ command }) => {
  // Electron 44 installs its binary on first require. electron-vite only looks for path.txt.
  if (command === 'serve' && !process.env.ELECTRON_EXEC_PATH)
    process.env.ELECTRON_EXEC_PATH = createRequire(import.meta.url)('electron')

  // 服务器地址在构建时写入客户端；发布构建必须显式提供 HTTPS 地址。
  const release = process.env.SOLIPAW_RELEASE_BUILD === '1'
  const serverURL = process.env.SOLIPAW_WEB_URL || (release ? '' : command === 'serve' ? 'http://localhost:3000' : 'https://solipaw.com')
  const server = parseServerOrigin(serverURL, release || command === 'build')
  const brand = desktopBrand(process.env.SOLIPAW_DESKTOP_EDITION)
  const localKey = resolve(__dirname, '../../.local-runtime/ai-catalog-dev/public.key')
  const catalogKey = process.env.AI_CATALOG_PUBLIC_KEY?.trim() ||
    (command === 'serve' && ['127.0.0.1', 'localhost', '[::1]'].includes(server.hostname) && existsSync(localKey)
      ? readFileSync(localKey, 'utf8').trim() : '')
  if (catalogKey && createPublicKey({ key: Buffer.from(catalogKey, 'base64'), type: 'spki', format: 'der' }).asymmetricKeyType !== 'ed25519')
    throw new Error('目录验签公钥须为 Ed25519')
  const branding = { __SOLIPAW_BRAND__: JSON.stringify(brand) }
  return {
    main: {
      define: {
        ...branding,
        __SOLIPAW_SERVER_URL__: JSON.stringify(server.origin),
        __AI_CATALOG_PUBLIC_KEY__: JSON.stringify(catalogKey),
      },
      build: {
        rolldownOptions: {
          input: { index: resolve(__dirname, 'src/main/index.ts'), core: resolve(__dirname, 'src/core/index.ts') },
        },
      },
    },
    preload: {
      define: branding,
      build: { externalizeDeps: false },
    },
    renderer: {
      define: { ...branding, __SOLIPAW_SERVER_URL__: JSON.stringify(server.origin) },
      plugins: [react(), tailwindcss(), contentSecurityPolicy(), {
        name: 'solipaw-title',
        transformIndexHtml: () => [{ tag: 'title', children: brand.name, injectTo: 'head' }],
      }],
      resolve: { alias: { '@': resolve(__dirname, 'src/renderer/src') }, dedupe: ['react', 'react-dom'] },
    },
  }
})
