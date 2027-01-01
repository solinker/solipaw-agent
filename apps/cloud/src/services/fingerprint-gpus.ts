import type { Payload } from 'payload'
import { fingerprintGpuSchema, type FingerprintGpu, type FingerprintGpuSample } from '@solipaw/contracts'

type GpuRow = {
  gpuId: string
  status: 'candidate' | 'active' | 'retired'
  platform: FingerprintGpu['platform']
  vendor: string
  name: string
  family?: string | null
  architecture?: string | null
  segment: string
  tier: string
  evidence: string
  webglVendor?: string | null
  webglRenderer?: string | null
  webgpuVendor?: string | null
  webgpuArchitecture?: string | null
  chipCores?: unknown
  chipMemoryGib?: unknown
  releaseYear?: number | null
  steamSharePct?: number | null
}

/** 后台的一行 → 下发给桌面端的形状；只有这里列出的字段会离开服务器，后台自己的备注、出处不下发。各个内核大版本通用。 */
export function toFingerprintGpus(rows: readonly GpuRow[], samples: readonly FingerprintGpuSample[] = []): FingerprintGpu[] {
  const captures = new Map<string, FingerprintGpuSample[]>()
  for (const sample of samples) {
    const group = captures.get(sample.gpuId)
    if (group) group.push(sample)
    else captures.set(sample.gpuId, [sample])
  }
  return rows
    .filter((row) => row.status !== 'candidate')
    .map((row) =>
      fingerprintGpuSchema.parse({
        id: row.gpuId,
        ...(captures.has(row.gpuId) && { samples: captures.get(row.gpuId) }),
        platform: row.platform,
        name: row.name,
        vendor: row.vendor,
        segment: row.segment,
        family: row.family ?? '',
        architecture: row.architecture ?? '',
        tier: row.tier,
        evidence: row.evidence,
        status: row.status,
        ...(row.releaseYear != null && { year: row.releaseYear }),
        ...(row.steamSharePct != null && { share: row.steamSharePct }),
        webgl: { vendor: row.webglVendor, renderer: row.webglRenderer },
        ...(row.webgpuVendor && row.webgpuArchitecture && { webgpu: { vendor: row.webgpuVendor, architecture: row.webgpuArchitecture } }),
        ...(Array.isArray(row.chipCores) && Array.isArray(row.chipMemoryGib) && {
          chip: { cores: row.chipCores, memoryGib: row.chipMemoryGib },
        }),
      })
    )
}

/** 内核能用的 GPU：启用的和已下线的（旧配置还引用着），按系统、厂商、型号排序，输出稳定。 */
export async function listFingerprintGpus(payload: Payload): Promise<FingerprintGpu[]> {
  const [{ docs }, { rows }] = await Promise.all([
    payload.find({
      collection: 'fingerprint-gpus',
      where: { status: { in: ['active', 'retired'] } },
      sort: ['platform', 'vendor', 'name'],
      pagination: false,
      depth: 0,
      overrideAccess: true,
    }),
    payload.db.pool.query<{ capture: FingerprintGpuSample }>(`
      SELECT sample || jsonb_build_object('gpuId', gpu_id) AS capture
      FROM public.solinker_gpu_samples
      ORDER BY gpu_id, engine, (sample->>'capturedAt')::timestamptz DESC, version
    `),
  ])
  return toFingerprintGpus(docs as unknown as GpuRow[], rows.map(row => row.capture))
}
