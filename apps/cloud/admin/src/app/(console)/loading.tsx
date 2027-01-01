import { Skeleton } from '@solipaw/ui/components/skeleton'
export default function Loading() {
  return <div className="space-y-4" role="status" aria-label="正在加载"><Skeleton className="h-8 w-40" /><Skeleton className="h-32 w-full" /></div>
}
