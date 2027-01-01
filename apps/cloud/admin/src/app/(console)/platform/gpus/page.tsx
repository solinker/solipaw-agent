import type { Metadata } from 'next'
import { GpuCatalog } from './gpu-catalog'

export const metadata: Metadata = { title: '指纹 GPU' }

export default function GpusPage() {
  return <GpuCatalog />
}
