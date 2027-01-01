import { useId, useMemo, useState } from 'react'
import type { ProxyPoolEntry } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { useLocale } from '@/i18n/locale-provider'
import { upstreamCandidates } from '../_lib/proxy-pool-view'
import { PoolProxySelect } from './proxy-form-parts'

/** 给选中的代理统一设前置代理（链式代理），或者去掉。会成环的代理不在可选里。 */
export function ProxyChainDialog({ ids, entries, busy, onChain, onClose }: {
  ids: readonly string[]; entries: readonly ProxyPoolEntry[]; busy: boolean; onChain(upstreamId: string | null): void; onClose(): void
}) {
  const { t } = useLocale()
  const id = useId()
  const candidates = useMemo(() => upstreamCandidates(entries, ids), [entries, ids])
  const [upstreamId, setUpstreamId] = useState<string | null>(null)
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('为 {count} 个代理设置前置代理', { count: ids.length })}</DialogTitle>
          <DialogDescription>{t('浏览器先连前置代理，再经它连这些代理，出口不变。')}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={(event) => {
          event.preventDefault()
          onChain(upstreamId)
        }}>
          <PoolProxySelect id={id} value={upstreamId} entries={candidates} noneLabel="不使用（去掉前置代理）" disabled={busy} onChange={setUpstreamId} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('取消')}</Button>
            <Button type="submit" disabled={busy}>{t(upstreamId ? '设置' : '去掉前置代理')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
