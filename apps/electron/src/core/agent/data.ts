import { dataPluginId, type ChatEvent } from '@solipaw/api/desktop'
import { DataToolsPlugin, dataManifest, dataToolPermission, type DataResult, type DataSource } from '@solipaw/data-tools'
import { ModelRequestError } from '../ai/transport'
import type { DatasetRegistry } from './dataset-registry'
import type { DataViews } from './data-views'
import type { AgentPlugins } from './plugins'
import type { ChatPlugin } from './host'

export function canReadData(catalog: AgentPlugins, scope: string) {
  return catalog.allowed(scope, dataPluginId, 'read')
}

/** The desktop owns identity, grants, expiry and persistence. Only explicitly selected tables get aliases. */
export function dataChat(datasets: DatasetRegistry, views: DataViews, catalog: () => AgentPlugins): ChatPlugin {
  return {
    manifest: dataManifest, enabled: false, permissions: ['read'],
    permission: dataToolPermission,
    requiresTools: true,
    include(input, enabled) {
      const { scope, id, dataAccess } = input
      if (!dataAccess) return false
      if (!enabled || !canReadData(catalog(), scope)) throw new Error('请先启用数据工具，并授予读取表格信息的权限。')
      const { revision, datasetIds, currentPluginId } = dataAccess
      const count = datasetIds.length + Number(!!currentPluginId)
      if (count === 0 || count > 8 || new Set(datasetIds).size !== datasetIds.length ||
          catalog().list(scope).revision !== revision ||
          (currentPluginId && !datasets.allowsCurrent(scope, currentPluginId)) ||
          datasetIds.some(key => !id || !datasets.metadata({ scope, id }, key)))
        throw new Error('所选表格已失效，请重新选择。')
      return true
    },
    forget: (scope, id) => views.clear(scope, id),
    reset: () => views.clear(),
    create({ input, thread, reply }) {
      const { scope, dataAccess } = input
      if (!dataAccess) throw new Error('缺少本轮表格授权。')
      const owner = { scope, id: thread, replyId: reply.id }
      const permitted = () => reply.status === 'streaming' && canReadData(catalog(), scope)
      const selected = [...dataAccess.datasetIds]
      let awaiting = dataAccess.currentPluginId
      function sources(): DataSource[] {
        if (!permitted()) return []
        // Pin the first publication from the chosen producer in this reply. Never follow a replacement.
        if (awaiting) {
          const current = datasets.current(owner, awaiting)
          if (current) {
            selected.push(current.datasetId)
            awaiting = undefined
          }
        }
        const live: DataSource[] = []
        for (const key of selected) {
          const source = datasets.metadata(owner, key)
          if (!source) return []
          const { rows, columns, expiresAt, ordinal, partial } = source
          live.push({ key, rows, columns, expiresAt, ordinal, partial })
        }
        return live
      }
      let pending: DataResult | undefined
      const plugin = new DataToolsPlugin<Extract<ChatEvent, { type: 'plugin' }>>({
        sources,
        allowed: permission => permitted() && catalog().allowed(scope, dataPluginId, permission),
        read(key) {
          if (!sources().some(source => source.key === key)) return null
          return datasets.read(owner, key)
        },
        unavailable: () => new ModelRequestError('数据来源或权限已失效，请重新选择表格。'),
        progress: description => ({ type: 'plugin', pluginId: dataPluginId, progress: { description } }),
        result(value) {
          const live = sources()
          const exportReady = value.operation === 'export'
          if (!catalog().allowed(scope, dataPluginId, exportReady ? 'export' : 'analyze') ||
              value.sources.some(ref => !live.some(source => source.key === ref.key && source.expiresAt === ref.expiresAt)))
            throw new Error('数据来源或权限已失效，请重新选择表格。')
          pending = value
        },
      })
      return {
        plugin,
        save() {
          // Do not publish intermediate results when the turn is cancelled or a verifier fails.
          if (!pending || reply.status === 'streaming') return false
          const result = pending
          pending = undefined
          if (reply.status !== 'complete' || !views.save(owner, result, datasets, catalog())) return false
          reply.dataResult = {
            rows: result.table.rows.length, columns: result.table.headers.length,
            kind: result.summary ? 'summary' : 'rows', exportReady: result.operation === 'export', partial: result.partial,
          }
          return true
        },
      }
    },
  }
}
