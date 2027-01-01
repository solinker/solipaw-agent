import { withPayload } from '@payloadcms/next/withPayload'
import type { NextConfig } from 'next'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(__filename)

const isDev = process.env.NODE_ENV === 'development'
const cspDirectives = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data: https:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? ' ws: wss:' : ''}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
]
const csp = cspDirectives.join('; ')
// Client navigation retains the initial document's CSP, including when entering auth. The Alibaba Cloud captcha
// loads its scripts and styles from alicdn.com (x.alicdn.com is its fallback), calls *.aliyuncs.com and reads its own
// data: images with fetch.
const captchaCDN = 'https://o.alicdn.com https://g.alicdn.com https://x.alicdn.com'
const frontendCSP = [
  ...cspDirectives.map((directive) =>
    directive.startsWith('script-src ') || directive.startsWith('style-src ')
      ? `${directive} ${captchaCDN}`
      : directive.startsWith('connect-src ')
        ? `${directive} data: https://*.aliyuncs.com`
        : directive),
  "frame-src 'self'",
].join('; ')

const startCSP = frontendCSP.replace(/connect-src 'self'/, "connect-src 'self' https://ipinfo.io https://ipwho.is")

const nextConfig: NextConfig = {
  agentRules: false,
  distDir: process.env.SOLIPAW_WEB_BUILD_DIR || '.next',
  devIndicators: false,
  transpilePackages: ['@solipaw/contracts', '@solipaw/ui'],
  // Payload caches one process-wide instance across instrumentation and request entries.
  // Keep the SDK and validation errors on the same native module identity in every entry.
  serverExternalPackages: ['payload', 'zod'],
  async headers() {
    return [
      {
        source: '/dashboard/:path*',
        headers: [{ key: 'Cache-Control', value: 'private, no-store, max-age=0' }],
      },
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: frontendCSP },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        // 浏览器启动页在页面里查出口 IP（start/_lib/start-probe.ts 的 exitSources），配置信息在 # 后面。
        source: '/start',
        headers: [
          { key: 'Content-Security-Policy', value: startCSP },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      ...['/admin/:path*', '/api/:path*'].map((source) => ({
        source,
        headers: [{ key: 'Content-Security-Policy', value: csp }],
      })),
      {
        source: '/register',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
        ],
      },
      {
        source: '/check-email',
        headers: [{ key: 'Cache-Control', value: 'private, no-store, max-age=0' }],
      },
      {
        source: '/verify-email',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        source: '/login',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        source: '/auth/google',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        source: '/auth/desktop',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        source: '/api/account/desktop-login/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        source: '/api/account/google/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
    ]
  },
  webpack: (webpackConfig) => {
    webpackConfig.resolve.extensionAlias = {
      '.cjs': ['.cts', '.cjs'],
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
    }

    return webpackConfig
  },
  turbopack: {
    root: path.resolve(dirname, '../..'),
  },
}

export default withPayload(nextConfig, { devBundleServerPackages: false })
