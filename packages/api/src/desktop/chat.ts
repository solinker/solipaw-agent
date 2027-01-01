import { eventIterator, oc } from '@orpc/contract'
import { pluginIdSchema } from './plugins.js'
import { modelSelectionSchema } from './models.js'
import { z } from 'zod'
import { chatBrowserContract, chatBrowserTargetSchema } from './chat-browsers.js'
export * from './chat-browsers.js'

const id = z.uuid()
const name = z.string().trim().min(1).max(100)
const scope = z.string().min(1).max(128)
const group = z.strictObject({ id, name })
const fields = {
  groupId: id.nullable(),
  profileId: id.nullable(),
  browserTarget: chatBrowserTargetSchema.optional(),
}
const validBrowser = (value: { profileId: string | null; browserTarget?: unknown }) =>
  !value.browserTarget || value.profileId === null
const summary = z.strictObject({ id, title: name, updatedAt: z.number().int(), ...fields })
const message = z.string().trim().min(1).max(32_000)
// The composer is empty after a send. History is fetched separately and never included in the sidebar.
export const chatDraftSchema = summary.extend({ message: z.string().max(32_000) })
const index = z.strictObject({ scope, groups: z.array(group), drafts: z.array(summary) })
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('createGroup'), name }),
  z.strictObject({ action: z.literal('renameGroup'), id, name }),
  z.strictObject({ action: z.literal('deleteGroup'), id }),
  z.strictObject({ action: z.literal('saveDraft'), id: id.optional(), ...fields, message }).refine(validBrowser),
  z.strictObject({ action: z.literal('renameDraft'), id, name }),
  z.strictObject({ action: z.literal('moveDraft'), id, groupId: id.nullable() }),
  z.strictObject({ action: z.literal('deleteDraft'), id }),
])

const outcome = z.enum(['idle', 'observed', 'pending', 'changed', 'unchanged', 'uncertain', 'interrupted'])
const counter = z.int().nonnegative()
export const collectionStats = z.strictObject({
  requested: z.int().min(1).max(100), pages: counter, rows: counter, duplicates: counter, columns: counter,
  status: z.enum(['running', 'complete', 'partial']),
  reason: z.enum(['interrupted', 'schema', 'limit', 'empty', 'unavailable', 'next', 'stale']).optional(),
})
export type CollectionStats = z.infer<typeof collectionStats>
const tableKey = z.strictObject({ scope, id, replyId: id })
const tableSource = z.strictObject({
  replyId: id, ordinal: z.int().positive(), partial: z.boolean(), rows: counter, columns: counter, expiresAt: z.int().positive(), updatedAt: z.int().positive(),
})
export type TaskTableSource = z.infer<typeof tableSource>
const taskTable = z.strictObject({
  expiresAt: z.int().positive(),
  headers: z.array(z.string()).max(128), rows: z.array(z.array(z.string()).max(128)).max(4999),
  pageNumbers: z.array(z.int().positive()).max(4999),
})
// Dataset identity is independent of the producing reply. Source permission names stay in the host.
const datasetSource = tableSource.omit({ replyId: true }).extend({ datasetId: id, pluginId: pluginIdSchema })
export type DatasetSource = z.infer<typeof datasetSource>
export const fileMaxBytes = 4 * 1024 * 1024
const fileInput = z.strictObject({
  scope, revision: counter, format: z.enum(['xlsx', 'csv', 'json']),
  content: z.string().min(4).max(Math.ceil(fileMaxBytes / 3) * 4),
  sheet: z.int().min(0).max(127).optional(),
})
const fileTable = z.strictObject({ headers: taskTable.shape.headers, rows: taskTable.shape.rows })
const filePreview = z.strictObject({
  sheets: z.array(z.string().max(128)).max(128), sheet: counter, table: fileTable.optional(),
})
const fileTarget = z.strictObject({ scope, id, datasetId: id })
export type FileInput = z.infer<typeof fileInput>
export type FilePreview = z.infer<typeof filePreview>
const dataAccess = z.strictObject({
  revision: counter,
  datasetIds: z.array(id).max(8).refine(ids => new Set(ids).size === ids.length), currentPluginId: pluginIdSchema.optional(),
}).refine(v => (v.currentPluginId || v.datasetIds.length > 0) && v.datasetIds.length + Number(!!v.currentPluginId) <= 8)
export type DataAccess = z.infer<typeof dataAccess>
const dataResult = z.strictObject({
  rows: counter, columns: counter, kind: z.enum(['rows', 'summary']), exportReady: z.boolean(), partial: z.boolean(),
})
export type DataResult = z.infer<typeof dataResult>
const dataView = taskTable.extend({
  pageNumbers: taskTable.shape.pageNumbers.optional(),
  rightPageNumbers: z.array(z.int().positive().nullable()).max(4999).optional(),
})
export type DataView = z.infer<typeof dataView>
export type TaskTableSnapshot = z.infer<typeof taskTable>
const browserCheckpoint = z.strictObject({
  stale: z.literal(true).optional(),
  automaticPages: counter.optional(),
  outcome, actions: counter, observations: counter, unchanged: counter, uncertain: counter, blocked: counter,
})

// Live approval tokens and the current origin never enter persisted chat history.
export const browserProgress = z.strictObject({
  phase: z.enum(['opening', 'selecting', 'running', 'approval', 'pausing', 'paused']),
  step: z.number().int().nonnegative(),
  tabs: z.array(z.strictObject({ id, position: z.number().int().positive(), origin: z.string().max(320) })).max(100).optional(),
  origin: z.string().max(320).optional(),
  // A pending approval must display every character to be submitted, including an entire option list.
  description: z.string().max(160_000).optional(),
  visual: z.enum(['ocr', 'screenshot']).optional(),
  outcome: outcome.optional(),
  remainingRequests: z.int().nonnegative().optional(),
  extraRequestsOffered: z.literal(8).optional(),
  collectionOffer: z.strictObject({
    pages: z.int().min(1).max(100), columns: counter, destination: z.string().min(1).max(2048).optional(),
  }).optional(),
  collection: collectionStats.optional(),
  paginationOffer: z.strictObject({
    destination: z.string().min(1).max(2048), next: z.int().positive(), limit: z.int().positive(),
  }).optional(),
  pagination: z.strictObject({ id, remaining: counter }).optional(),
  canTrustReads: z.literal(true).optional(),
  canTrustWait: z.literal(true).optional(),
  readGrant: z.strictObject({ id, waiting: z.boolean() }).optional(),
  requestId: id.optional(),
})
export const pageControl = z.strictObject({
  scope, id, replyId: id, action: z.enum(['approve', 'reject', 'pause', 'resume', 'select']), requestId: id.optional(), pageId: id.optional(),
})
export const browserControl = pageControl.extend({
  action: z.enum([...pageControl.shape.action.options, 'revokeGrant']),
  grantCollection: z.literal(true).optional(),
  grantPagination: z.literal(true).optional(),
  grantWaiting: z.literal(true).optional(),
  trustReads: z.literal(true).optional(),
  extendBudget: z.literal(true).optional(),
})
export type PageControl = z.infer<typeof pageControl>
export type BrowserProgress = z.infer<typeof browserProgress>
export type BrowserControl = z.infer<typeof browserControl>

export const chatMessageSchema = z.strictObject({
  id, role: z.enum(['user', 'assistant']), text: z.string(),
  // The plugins activated by Core during this reply. Never supplied by the composer.
  pluginIds: z.array(pluginIdSchema).min(1).optional(),
  dataResult: dataResult.optional(),
  browserKey: z.string().max(200).optional(),
  collection: collectionStats.optional(),
  browserCheckpoint: browserCheckpoint.optional(),
  browserSteps: z.strictObject({ snapshots: z.number().int().nonnegative(), actions: z.number().int().nonnegative() }).optional(),
  createdAt: z.number().int(), selection: modelSelectionSchema.optional(),
  status: z.enum(['complete', 'streaming', 'stopped', 'error']), error: z.string().optional(),
})
const history = z.strictObject({ messages: z.array(chatMessageSchema), selection: modelSelectionSchema.nullable() })
const send = z.strictObject({
  scope, id: id.optional(), ...fields, selection: modelSelectionSchema,
  message: message.optional(), retry: z.boolean().optional(),
  recover: z.literal(true).optional(),
  dataAccess: dataAccess.optional(),
}).refine(validBrowser)
  .refine(value => !value.dataAccess || (!value.retry && !value.recover && (value.id || !value.dataAccess.datasetIds.length)))
  .refine(value => !value.recover || (!!value.id && !value.retry))
  .refine(value => value.retry ? Boolean(value.id && !value.message) : Boolean(value.message))
const event = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('start'), id, index, history }),
  z.strictObject({ type: z.literal('browser'), progress: browserProgress }),
  z.strictObject({ type: z.literal('plugin'), pluginId: pluginIdSchema,
    progress: z.strictObject({ description: z.string().trim().min(1).max(320) }) }),
  z.strictObject({ type: z.literal('delta'), text: z.string() }),
  z.strictObject({ type: z.literal('finish'), history }),
])

export type ChatMessage = z.infer<typeof chatMessageSchema>
export type ChatEvent = z.infer<typeof event>
export type ChatHistory = z.infer<typeof history>
export type ChatSend = z.infer<typeof send>
export type ChatIndex = z.infer<typeof index>
export type ChatGroup = z.infer<typeof group>
export type ChatSummary = z.infer<typeof summary>
export type ChatDraft = z.infer<typeof chatDraftSchema>
export type ChatCommand = z.infer<typeof command>

/** 对话只写入本机。列表不携带正文，切换账号后旧请求中的 scope 自动失效。 */
export const chatContract = {
  ...chatBrowserContract,
  previewFile: oc.input(fileInput).output(filePreview),
  importFile: oc.input(fileInput.extend({
    id: id.optional(), ...fields, message: z.string().max(32_000),
  }).refine(validBrowser)).output(z.strictObject({ id, index, source: datasetSource })),
  fileSources: oc.input(z.strictObject({ scope, id })).output(z.array(datasetSource).max(8)),
  fileTable: oc.input(fileTarget).output(fileTable.nullable()),
  discardFile: oc.input(fileTarget).output(z.strictObject({ removed: z.boolean() })),
  dataSources: oc.input(z.strictObject({ scope, id })).output(z.array(datasetSource).max(8)),
  dataView: oc.input(tableKey).output(dataView.nullable()),
  discardDataView: oc.input(tableKey).output(z.strictObject({ removed: z.boolean() })),
  taskTableSources: oc.input(tableKey).output(z.array(tableSource).max(7)),
  taskTable: oc.input(tableKey.extend({ unique: z.boolean() })).output(taskTable.nullable()),
  discardTable: oc.input(tableKey).output(z.strictObject({ removed: z.boolean() })),
  list: oc.output(index),
  history: oc.input(z.strictObject({ scope, id })).output(history),
  send: oc.input(send).output(eventIterator(event)),
  control: oc.input(browserControl).output(z.strictObject({ ok: z.boolean() })),
  leave: oc.input(z.strictObject({ scope, id, replyId: id })).output(z.void()),
  stop: oc.input(z.strictObject({ scope, id })).output(z.strictObject({ stopped: z.boolean() })),
  get: oc.input(z.strictObject({ scope, id })).output(chatDraftSchema.nullable()),
  change: oc.input(z.strictObject({ scope, command })).output(z.strictObject({ index, id })),
}
