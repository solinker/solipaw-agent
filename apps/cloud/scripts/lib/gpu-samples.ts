import { fingerprintGpuSampleSchema } from '@solipaw/contracts'
import { postgresTransaction, type DatabasePool } from '../../src/services/postgres-transaction'

/** Validate the whole capture file before changing any observations. A dry run is read-only. */
export async function importGpuSamples(pool: DatabasePool, input: unknown, apply = false) {
  const parsed = fingerprintGpuSampleSchema.array().min(1).safeParse(input)
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.')
    throw new Error(field ? `GPU 样本字段无效（${field}）` : '需要非空的 GPU 样本数组')
  }
  const samples = parsed.data
  return postgresTransaction(pool, async (client) => {
    const result = await client.query<{ gpu_id: string; platform: string; webgl_renderer: string }>(
      `SELECT gpu_id, platform, webgl_renderer FROM public.fingerprint_gpus
       WHERE gpu_id = ANY($1::varchar[]) AND status = 'active'${apply ? ' FOR SHARE' : ''}`,
      [samples.map(sample => sample.gpuId)]
    )
    const devices = new Map(result.rows.map(row => [row.gpu_id, row]))
    // 同名核显可能有多个 PCI 设备号。Firefox 的归一化结果通常没有设备号，不能由名称反推。
    const deviceId = (renderer?: string | null) => /\(0x([0-9a-f]{8})\)/i.exec(renderer ?? '')?.[1]?.toLowerCase()
    for (const [index, sample] of samples.entries()) {
      const gpu = devices.get(sample.gpuId)
      if (gpu?.platform !== sample.platform)
        throw new Error(`第 ${index + 1} 条样本的 GPU 未启用或系统不匹配`)
      if (sample.platform === 'windows') {
        const expected = deviceId(gpu.webgl_renderer)
        for (const gl of [sample.webgl1, sample.webgl2]) {
          const observed = deviceId(gl?.unmaskedRenderer)
          if (observed && observed !== expected) throw new Error(`第 ${index + 1} 条样本的设备号与目录不符`)
        }
      }
    }
    if (!apply) return { checked: samples.length, written: 0 }

    // One winner per key in the batch. Replaying a file or importing an older capture is a no-op.
    const written = await client.query(`
      INSERT INTO public.solinker_gpu_samples AS stored (gpu_id, sample)
      SELECT DISTINCT ON (item->>'gpuId', item->>'engine', item->>'version')
        item->>'gpuId', item - 'gpuId'
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS inputs(item, position)
      ORDER BY item->>'gpuId', item->>'engine', item->>'version', (item->>'capturedAt')::timestamptz DESC, position
      ON CONFLICT (gpu_id, engine, version) DO UPDATE SET sample = EXCLUDED.sample
        WHERE (stored.sample->>'capturedAt')::timestamptz < (EXCLUDED.sample->>'capturedAt')::timestamptz
    `, [JSON.stringify(samples)])
    return { checked: samples.length, written: written.rowCount }
  }, !apply)
}
