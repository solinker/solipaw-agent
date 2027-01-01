import type { ComponentType } from 'react'
import {
  ClipboardListIcon,
  CloudSyncIcon,
  DatabaseIcon,
  GlobeIcon,
  MonitorIcon,
  PuzzleIcon,
  SlidersHorizontalIcon,
} from 'lucide-react'
import { SheetNav } from '@/components/sheet-nav'
import { fingerprintCategories, type FingerprintCategory } from '../../_lib/fingerprint-categories'

export const categoryMeta: Record<
  FingerprintCategory,
  { title: string; Icon: ComponentType<{ className?: string }> }
> = {
  common: { title: '常用', Icon: ClipboardListIcon },
  device: { title: '设备', Icon: MonitorIcon },
  network: { title: '网络', Icon: GlobeIcon },
  data: { title: '数据', Icon: DatabaseIcon },
  extensions: { title: '扩展', Icon: PuzzleIcon },
  sync: { title: '同步', Icon: CloudSyncIcon },
  advanced: { title: '高级', Icon: SlidersHorizontalIcon },
}

export const categoryNavClass =
  'max-sm:[&_button]:min-w-10 max-sm:[&_button]:px-1 max-sm:gap-0.5 [&_button[aria-current]]:bg-primary/10 [&_button[aria-current]]:text-link sm:w-26 sm:gap-1.5 sm:px-2 sm:[&_button]:flex-row sm:[&_button]:justify-start sm:[&_button]:gap-2 sm:[&_button]:px-2 sm:[&_button]:py-2.5 sm:[&_button]:text-sm'

export function CategoryNav({
  active,
  firefox,
  cloud,
  invalid,
  changed,
  onSelect,
}: {
  active: FingerprintCategory
  firefox: boolean
  cloud: boolean
  invalid: ReadonlySet<FingerprintCategory>
  changed: ReadonlySet<FingerprintCategory>
  onSelect: (category: FingerprintCategory) => void
}) {
  const available = fingerprintCategories.filter(id =>
    id === 'sync' ? cloud && !firefox : id !== 'extensions' || !firefox
  )
  const items = available.map((id) => ({
    id,
    ...categoryMeta[id],
    mark: invalid.has(id)
      ? ('invalid' as const)
      : changed.has(id)
        ? ('changed' as const)
        : undefined,
  }))
  return (
    <SheetNav className={categoryNavClass} groups={[items]} active={active} onSelect={onSelect} />
  )
}
