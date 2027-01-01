import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import pg from 'pg'
import { assertCurrentDatabase } from '../src/services/database-schema'
import type { DatabasePool } from '../src/services/postgres-transaction'
import { assertDevelopmentEnvironment } from './lib/development-environment'
import { importGpuSamples } from './lib/gpu-samples'

let pool: pg.Pool | undefined
try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { apply: { type: 'boolean' } } })
  if (positionals.length !== 1)
    throw new Error('用法 pnpm --filter @solipaw/cloud dev:import-gpu-samples <本机样本.json> [--apply]')
  assertDevelopmentEnvironment(process.env)
  const input = JSON.parse(await readFile(positionals[0]!, 'utf8')) as unknown
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
  const database = pool as unknown as DatabasePool
  await assertCurrentDatabase(database)
  const result = await importGpuSamples(database, input, values.apply)
  console.info(JSON.stringify({ event: 'gpu_samples', apply: Boolean(values.apply), ...result }))
} catch (error) {
  console.error(error instanceof SyntaxError ? 'GPU 样本文件不是有效的 JSON' :
    error instanceof Error ? error.message : 'GPU 样本导入失败')
  process.exitCode = 1
} finally {
  await pool?.end()
}
