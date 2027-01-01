import { queryTable, summaryTable, type TaskTableSnapshot } from '@solipaw/task-data'
import type { TableSettings } from './table-controls'

export type TableView = {
  headers: string[]
  rows: string[][]
  pageNumbers?: number[]
  rightPageNumbers?: (number | null)[]
  matched: number
}

/** Pagination slices this view for display. Excel uses all of the same rows, without the page metadata. */
export function tableView(source: TaskTableSnapshot, settings: TableSettings, search: string, t: (text: string) => string): TableView {
  const { filters, sort, summary } = settings
  const result = queryTable(source, { filters, sort, search })
  const matched = result.rows.length
  if (!summary) return { ...result, matched }

  const { column, groupBy } = summary
  const { headers, rows } = summaryTable(result, column, groupBy, t)
  return { headers, rows, matched }
}
