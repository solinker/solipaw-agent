import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { useLocale } from '@/i18n/locale-provider'
import type { TableView } from './table-view'

const size = 20

export function ResultGrid({ view, page, setPage, footer }: {
  view: TableView; page: number; setPage(page: number): void; footer?: string
}) {
  const { t } = useLocale()
  const { headers, rows, pageNumbers, rightPageNumbers, matched } = view
  const pageCount = Math.ceil(rows.length / size)
  const start = page * size
  return <>
    <div className="min-h-32 overflow-auto rounded-lg border">
      <table className="w-full text-left text-sm select-text">
        <thead className="bg-muted sticky top-0">
          <tr>
            {pageNumbers && <th className="px-3 py-2 whitespace-nowrap">{t(rightPageNumbers ? '当前表页序' : '来源页')}</th>}
            {rightPageNumbers && <th className="px-3 py-2 whitespace-nowrap">{t('关联表页序')}</th>}
            {headers.map((title, i) => <th key={i} className="min-w-24 px-3 py-2 wrap-anywhere"><bdi>{title}</bdi></th>)}
          </tr>
        </thead>
        <tbody className="divide-y" key={page}>
          {rows.slice(start, start + size).map((row, index) => (
            <tr key={index}>
              {pageNumbers && <td className="text-muted-foreground px-3 py-2 tabular-nums">{pageNumbers[start + index]}</td>}
              {rightPageNumbers && <td className="text-muted-foreground px-3 py-2 tabular-nums">{rightPageNumbers[start + index] ?? '—'}</td>}
              {row.map((cell, i) =>
                <td key={i} className="max-w-sm px-3 py-2 align-top whitespace-pre-wrap wrap-anywhere"><bdi>{cell}</bdi></td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="text-muted-foreground p-4 text-center">{t('没有匹配的记录')}</p>}
    </div>
    <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
      <span data-testid={footer ? 'data-total' : 'collection-total'}>{footer ?? (pageNumbers
        ? t('共 {count} 行，导出所有匹配行，不含来源页列。', { count: rows.length })
        : t('共 {count} 行，导出 {groups} 组汇总。', { count: matched, groups: rows.length }))}</span>
      {pageCount > 1 && <div className="flex items-center gap-2">
        <Button variant="outline" size="icon-sm" aria-label={t('上一页')} disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft /></Button>
        <span className="tabular-nums">{page + 1} / {pageCount}</span>
        <Button variant="outline" size="icon-sm" aria-label={t('下一页')} disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}><ChevronRight /></Button>
      </div>}
    </div>
  </>
}
