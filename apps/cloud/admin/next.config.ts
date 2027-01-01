import type { NextConfig } from 'next'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dev = process.env.NODE_ENV === 'development'
const config: NextConfig = {
  agentRules: false,
  distDir: process.env.ADMIN_NEXT_DIST_DIR || '.next',
  devIndicators: false,
  transpilePackages: ['@solipaw/contracts', '@solipaw/ui'],
  turbopack: { root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..') },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'Content-Security-Policy', value: [
          "default-src 'self'", "base-uri 'self'", "frame-ancestors 'none'", "form-action 'self'",
          "object-src 'none'", "img-src 'self' data:", "style-src 'self' 'unsafe-inline'",
          `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
          `connect-src 'self'${dev ? ' ws: wss:' : ''}`,
        ].join('; ') },
      ],
    }]
  },
}
export default config
