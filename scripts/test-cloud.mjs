// Each suite owns a disposable PostgreSQL instance. Never read a configured DATABASE_URL.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const binary = process.env.SOLIPAW_TEST_BROWSER_EXECUTABLE
if (binary && !binary.includes('FingerprintDev/')) throw new Error('真实内核测试只接受支持回环授权的 m159 FingerprintDev 构建')
if (!binary) console.warn('未提供 SOLIPAW_TEST_BROWSER_EXECUTABLE，跳过真实内核启动。')

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
async function runSuite(suite, ...tests) {
  const database = 'solipaw_' + suite + '_check'
  const container = docker('run', '--rm', '-d', '--name', 'solipaw-' + suite + '-' + randomUUID(),
    '-p', '127.0.0.1::5432', '-e', 'POSTGRES_DB=' + database, '-e', 'POSTGRES_PASSWORD=local-' + suite + '-test', 'postgres:16-alpine')
  try {
    const port = docker('port', container, '5432').match(/^127\.0\.0\.1:(\d+)$/)?.[1]
    if (!port) throw new Error('未获取测试 PostgreSQL 的回环端口')
    for (let attempts = 0; ; attempts++) {
      try {
        docker('exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', database)
        break
      } catch (error) {
        if (attempts >= 50) throw error
        await sleep(300)
      }
    }
    const env = { ...process.env, ['SOLIPAW_' + suite.toUpperCase() + '_TEST_PORT']: port }
    if (suite === 'lease') {
      docker('exec', container, 'createdb', '-U', 'postgres', 'solipaw_upgrade_check')
      env.SOLIPAW_MIGRATION_TEST_PORT = port
    }
    execFileSync(process.execPath, ['--import', 'tsx', '--test', ...tests], {
      cwd: fileURLToPath(new URL('../apps/cloud/', import.meta.url)), stdio: 'inherit', env,
    })
  } finally {
    docker('rm', '-f', container)
  }
}

if (!process.argv.includes('--leases')) {
  await runSuite('catalog', 'tests/ai-catalog.test.ts')
  await runSuite('auth', 'tests/desktop-auth.test.mjs')
  await runSuite('upload', 'tests/object-upload.test.mjs')
}
await runSuite('lease', 'tests/migrations.test.ts', 'tests/browser-leases.test.mjs')
