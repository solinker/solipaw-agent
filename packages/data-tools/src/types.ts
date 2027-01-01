import type { TaskTableSnapshot } from '@solipaw/task-data'
import type { DataPermission } from './manifest.js'

/** Host-private identity. Only a fresh random alias of this key may enter the model transcript. */
export interface DataSource {
  key: string
  expiresAt: number
  rows: number
  columns: number
  partial: boolean
  ordinal: number
}

export interface DataResult {
  table: TaskTableSnapshot
  sources: DataSource[]
  operation: 'filter' | 'sort' | 'aggregate' | 'join' | 'export'
  partial: boolean
  /** Grouped output has no single source page; its pageNumbers array is empty. */
  summary: boolean
}

export interface DataToolsHost<Progress = never> {
  /** Only metadata for the currently authorized, live, complete-page snapshots. */
  sources(): readonly DataSource[]
  read(key: string): TaskTableSnapshot | null
  allowed(permission: DataPermission): boolean
  result(value: DataResult): void
  unavailable?(): Error
  progress?(label: string): Progress
}
