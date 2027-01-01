import { summarizeTable } from './query.js'
import { validateTable, type TaskTableSnapshot } from './snapshot.js'

/** The same bounded summary grid is used by manual previews, assistant results and Excel. */
export function summaryTable(source: TaskTableSnapshot, column: number, groupBy?: number, t: (label: string) => string = text => text) {
  const statistics = summarizeTable(source, column, groupBy)
  const field = source.headers[column]
  const headers = [
    groupBy === undefined ? t('分组') : source.headers[groupBy], t('行数'),
    ...['非空', '不同值', '数值个数', '合计', '平均值', '最小值', '最大值'].map(label => t(label) + ' · ' + field),
  ]
  const rows = statistics.map(row => [
    groupBy === undefined ? t('全部记录') : row.group, String(row.count), String(row.nonEmpty),
    String(row.distinct), String(row.numeric), row.sum, row.average, row.min, row.max,
  ])
  validateTable({ headers, rows })
  return { headers, rows, statistics }
}
