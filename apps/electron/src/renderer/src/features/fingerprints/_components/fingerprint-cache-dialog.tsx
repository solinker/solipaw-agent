import { useCallback, useEffect, useState } from 'react'
import { SquareIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react'
import type { FingerprintCacheType, FingerprintCacheUsage } from '@solipaw/contracts'
import { Alert, AlertDescription } from '@solipaw/ui/components/alert'
import { Button } from '@solipaw/ui/components/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { Spinner } from '@solipaw/ui/components/spinner'
import { ListBody as TableBody, ListCell as TableCell, ListHead as TableHead, ListHeaderRow, ListRow as TableRow, ListTable as Table, ListTableHeader as TableHeader } from '@/components/list-table'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from '@/providers/desktop-provider'
import { errorToast } from '@/hooks/use-error-toast'
import { formatBytes, formatDateTime } from '../_lib/fingerprint-format'

const labels: Record<FingerprintCacheType, string> = {
  cookies: 'Cookie',
  localStorage: 'Local Storage',
  indexedDB: 'IndexedDB',
  cache: '缓存文件',
  history: '历史记录',
  extensions: '插件数据',
}

const barColors: Record<FingerprintCacheType, string> = {
  cache: 'var(--chart-1)',
  indexedDB: 'var(--chart-2)',
  extensions: 'var(--chart-3)',
  history: 'var(--chart-4)',
  cookies: 'var(--chart-5)',
  localStorage: 'var(--info)',
}

/**
 * 配置的“缓存数据”：顶部可视化展示总占用与各类占比，支持按类或一键清空；
 * 浏览器运行中时提示并提供直接停止浏览器的入口。
 */
export function FingerprintCacheDialog({
  id,
  name,
  running,
  onStop,
  onClose,
}: {
  id: string
  name: string
  running: boolean
  onStop?: () => void
  onClose: () => void
}) {
  const { t, locale } = useLocale()
  const { client } = useCore()
  const [usage, setUsage] = useState<FingerprintCacheUsage[] | null>(null)
  const [clearing, setClearing] = useState<FingerprintCacheType | 'all' | null>(null)
  const load = useCallback(async () => {
    if (!client) return
    try {
      setUsage(await client.browsers.cacheUsage({ id }))
    } catch (cause) {
      toast.add({ ...errorToast, title: t('读取缓存数据失败'), description: t(cause instanceof Error ? cause.message : '本机服务暂时不可用') })
    }
  }, [client, id, t])
  useEffect(() => {
    void load()
  }, [load])
  const clear = async (type: FingerprintCacheType) => {
    if (!client) return
    setClearing(type)
    try {
      await client.browsers.clearCache({ id, type })
      toast.add({ type: 'success', title: t('已清空 {type}', { type: t(labels[type]) }) })
      await load()
    } catch (cause) {
      toast.add({ ...errorToast, title: t('清空失败'), description: t(cause instanceof Error ? cause.message : '本机服务暂时不可用') })
    } finally {
      setClearing(null)
    }
  }
  const clearAll = async () => {
    if (!client || !usage) return
    const nonEmpty = usage.filter((item) => item.bytes > 0)
    if (!nonEmpty.length) return
    setClearing('all')
    try {
      for (const item of nonEmpty) {
        await client.browsers.clearCache({ id, type: item.type })
      }
      toast.add({ type: 'success', title: t('已清空全部缓存数据') })
      await load()
    } catch (cause) {
      toast.add({ ...errorToast, title: t('清空失败'), description: t(cause instanceof Error ? cause.message : '本机服务暂时不可用') })
      await load()
    } finally {
      setClearing(null)
    }
  }
  const totalBytes = usage?.reduce((sum, item) => sum + item.bytes, 0) ?? 0
  return (
    <Dialog open onOpenChange={(open) => !open && !clearing && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="truncate">{t('缓存数据')} · {name}</DialogTitle>
        </DialogHeader>
        {running && (
          <Alert className="border-warning/40 bg-warning/10 py-2.5">
            <TriangleAlertIcon className="text-warning size-4" />
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-warning">{t('浏览器运行中，停止后才能清空')}</span>
              {onStop && (
                <Button type="button" size="xs" variant="outline" onClick={onStop}>
                  <SquareIcon className="size-3" />{t('停止浏览器')}
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}
        {usage && (
          <div className="bg-muted/40 space-y-2 rounded-lg border px-3.5 py-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-muted-foreground text-xs">{t('本机数据目录总占用')}</span>
              <span className="text-sm font-semibold tabular-nums">{totalBytes ? formatBytes(totalBytes) : '0 B'}</span>
            </div>
            <div className="bg-border/60 flex h-2 w-full overflow-hidden rounded-full">
              {totalBytes > 0 && usage
                .filter((item) => item.bytes > 0)
                .map((item) => (
                  <div
                    key={item.type}
                    style={{
                      width: `${Math.max(2, (item.bytes / totalBytes) * 100)}%`,
                      backgroundColor: barColors[item.type],
                    }}
                    title={`${t(labels[item.type])}: ${formatBytes(item.bytes)}`}
                  />
                ))}
            </div>
          </div>
        )}
        <div>
          <Table aria-label={t('缓存数据')}>
            <TableHeader>
              <ListHeaderRow>
                <TableHead className="pl-4">{t('缓存类型')}</TableHead>
                <TableHead>{t('大小')}</TableHead>
                <TableHead>{t('更新时间')}</TableHead>
                <TableHead className="w-16 pr-4 text-right">{t('操作')}</TableHead>
              </ListHeaderRow>
            </TableHeader>
            <TableBody>
              {usage ? usage.map((item) => (
                <TableRow key={item.type}>
                  <TableCell className="pl-4">
                    <span className="inline-flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-xs"
                        style={{ backgroundColor: barColors[item.type] }}
                      />
                      {t(labels[item.type])}
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums">{item.bytes ? formatBytes(item.bytes) : '-'}</TableCell>
                  <TableCell className="tabular-nums">{item.updatedAt ? formatDateTime(item.updatedAt, locale) : '-'}</TableCell>
                  <TableCell className="pr-4 text-right">
                    <Button
                      size="icon-sm"
                      variant="outline"
                      aria-label={t('清空 {type}', { type: t(labels[item.type]) })}
                      title={running ? t('浏览器运行中，停止后才能清空') : t('清空 {type}', { type: t(labels[item.type]) })}
                      disabled={running || !item.bytes || Boolean(clearing)}
                      onClick={() => void clear(item.type)}
                    >
                      {clearing === item.type ? <Spinner /> : <Trash2Icon />}
                    </Button>
                  </TableCell>
                </TableRow>
              )) : (
                <TableRow>
                  <TableCell colSpan={4} className="h-24 text-center"><Spinner className="mx-auto" /></TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            disabled={running || !totalBytes || Boolean(clearing)}
            onClick={() => void clearAll()}
          >
            {clearing === 'all' ? <Spinner /> : <Trash2Icon />}
            {t('清空全部')}
          </Button>
          <Button disabled={Boolean(clearing)} onClick={onClose}>{t('关闭')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
