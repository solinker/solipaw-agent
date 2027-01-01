import type { Metadata } from 'next'
import { KernelCatalog } from './kernel-catalog'

export const metadata: Metadata = { title: '浏览器内核' }

export default function KernelsPage() {
  return <KernelCatalog />
}
