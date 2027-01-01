// Opt-in comparison only. Run the SDK and Chromium in a disposable workspace with no host credentials.
import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const binary = process.env.SOLIPAW_TEST_BROWSER_EXECUTABLE
if (!binary) {
  console.warn('未设置 SOLIPAW_TEST_BROWSER_EXECUTABLE，未执行真实内核测试。')
  process.exit(0)
}
if (!binary.includes('FingerprintDev/')) throw new Error('仅允许回环授权的 FingerprintDev 内核')
const fixture = await mkdtemp(join(tmpdir(), 'solipaw-bu-'))
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const env = {
  HOME: fixture, TMPDIR: fixture, PATH: [dirname(process.execPath), '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'), NODE_ENV: 'test',
  SOLIPAW_TEST_BROWSER_EXECUTABLE: binary, SOLIPAW_BU_FIXTURE: fixture,
  DO_NOT_TRACK: '1', ANONYMIZED_TELEMETRY: 'false',
}
let pg
try {
  execFileSync('npm', ['install', '--ignore-scripts', '--no-fund', '--no-audit', '--save-exact',
    '@browser_use/pi@0.1.0', '@earendil-works/pi-ai@0.85.1'], { cwd: fixture, env: { ...env, PATH: process.env.PATH, VOLTA_HOME: process.env.VOLTA_HOME }, stdio: 'inherit' })
  await copyFile(new URL('./scenario.mjs', import.meta.url), join(fixture, 'scenario.mjs'))
  pg = docker('run', '--rm', '-d', '-p', '127.0.0.1::5432', '-e', 'POSTGRES_DB=solipaw_bu_check',
    '-e', 'POSTGRES_PASSWORD=local-bu-test', 'postgres:16-alpine')
  const port = docker('port', pg, '5432').match(/^127\.0\.0\.1:(\d+)$/)?.[1]
  if (!port) throw new Error('测试 PostgreSQL 未绑定回环地址')
  for (let i = 0; ; i++) {
    try {
      docker('exec', pg, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'solipaw_bu_check')
      break
    } catch (error) {
      if (i > 50) throw error
      await sleep(300)
    }
  }
  execFileSync(process.execPath, ['--import', 'tsx', '--test', join(import.meta.dirname, 'm159.test.mjs')], {
    cwd: fileURLToPath(new URL('../../../apps/cloud/', import.meta.url)), stdio: 'inherit',
    env: { ...env, SOLIPAW_BU_PG_PORT: port },
  })
} finally {
  try { if (pg) docker('rm', '-f', pg) } finally { await rm(fixture, { recursive: true, force: true }) }
}
