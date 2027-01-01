import { z } from 'zod'
import {
  browserPluginId, pluginChangeSchema, pluginIdSchema, pluginManifestSchema, pluginPermissionsSchema,
  type PluginCatalog, type PluginChange, type PluginEntry, type PluginManifest,
} from '@solipaw/api/desktop'
import type { KeyValueRepository } from '../storage/repositories'

export interface BuiltInPlugin {
  manifest: PluginManifest
  enabled: boolean
  permissions: readonly string[]
}

const grant = z.strictObject({ id: pluginIdSchema, enabled: z.boolean(), permissions: pluginPermissionsSchema })
const saved = z.strictObject({
  revision: z.int().positive(),
  grants: z.array(grant).refine(items => new Set(items.map(item => item.id)).size === items.length),
})
const invalid = () => new Error('插件配置无效，未授予权限。')
const key = (scope: string) => 'pluginGrants:' + scope

function valid(manifest: PluginManifest, permissions: readonly string[]) {
  return permissions.every(id => manifest.capabilities.some(item => item.id === id)) &&
    manifest.capabilities.every(item => !item.required || permissions.includes(item.id))
}

// One-time import only. Prefer newer per-workspace settings and never re-enable a removed plugin.
// Earlier catalogs did not support pixel access, even if a record claimed otherwise.
function importBrowserGrants(values: KeyValueRepository) {
  const marker = 'builtInPluginGrantsImported'
  if (values.get(marker)) return
  const previous = z.strictObject({
    revision: z.int().positive(), installed: z.array(z.looseObject({ id: z.string() })),
  })
  const browser = grant.extend({
    id: z.literal(browserPluginId),
    permissions: pluginPermissionsSchema.refine(ids => ids.includes('read') &&
      ids.every(id => ['read', 'navigate', 'interact', 'ocr', 'screenshot'].includes(id))),
  })
  values.transaction(() => {
    for (const prefix of ['browserPlugins:', 'agentPlugins:']) {
      for (const row of values.entries(prefix)) {
        const destination = key(row.key.slice(prefix.length))
        if (values.get(destination) !== null) continue
        const source = previous.safeParse(row.value).data
        const entries = prefix === 'browserPlugins:' ? source?.installed
          : source?.installed.filter(item => item.id === browserPluginId)
        const imported = entries?.length === 1 ? browser.safeParse(entries[0]).data : undefined
        if (imported && prefix === 'agentPlugins:')
          imported.permissions = imported.permissions.filter(id => ['read', 'navigate', 'interact'].includes(id))
        values.set(destination, {
          revision: source?.revision ?? 1,
          grants: [imported ?? { id: browserPluginId, enabled: false, permissions: ['read'] }],
        })
      }
    }
    values.set(marker, true)
  })
}

/** Only explicit application registrations provide definitions. SQLite contains grants, never executable metadata. */
export class AgentPlugins {
  private readonly definitions = new Map<string, PluginEntry>()

  constructor(
    private readonly values: KeyValueRepository, definitions: readonly BuiltInPlugin[],
    private readonly changed?: (scope: string, id: string) => void,
  ) {
    for (const definition of definitions) {
      const manifest = pluginManifestSchema.parse(definition.manifest)
      const permissions = pluginPermissionsSchema.parse(definition.permissions)
      if (this.definitions.has(manifest.id) || !valid(manifest, permissions)) throw invalid()
      this.definitions.set(manifest.id, { manifest, enabled: definition.enabled, permissions })
    }
    importBrowserGrants(values)
  }

  private read(scope: string) {
    const raw = this.values.get(key(scope))
    if (raw === null) return null
    const state = saved.safeParse(raw)
    if (!state.success) throw invalid()
    return state.data
  }

  private resolve(id: string, state: ReturnType<AgentPlugins['read']>): PluginEntry {
    const definition = this.definitions.get(id)
    if (!definition) throw invalid()
    if (!state) return definition
    const { manifest } = definition
    const stored = state.grants.find(item => item.id === id)
    // A newly added plugin must not inherit privileges from another plugin in this workspace.
    if (!stored) return { manifest, enabled: false, permissions: manifest.capabilities.filter(c => c.required).map(c => c.id) }
    if (!valid(manifest, stored.permissions)) throw invalid()
    return { manifest, enabled: stored.enabled, permissions: stored.permissions }
  }

  list(scope: string): PluginCatalog {
    const state = this.read(scope)
    const entries = Array.from(this.definitions.keys(), id => structuredClone(this.resolve(id, state)))
    return { scope, revision: state?.revision ?? 0, entries }
  }

  change(raw: PluginChange): PluginCatalog {
    const parsed = pluginChangeSchema.safeParse(raw)
    if (!parsed.success) throw invalid()
    const { scope, revision, command } = parsed.data
    const result = this.values.transaction(() => {
      const catalog = this.list(scope)
      if (catalog.revision !== revision) throw new Error('插件列表已更新，请重新确认。')
      const entry = catalog.entries.find(item => item.manifest.id === command.id)
      if (!entry) throw invalid()
      if (command.action === 'grant') {
        if (!valid(entry.manifest, command.permissions)) throw invalid()
        entry.permissions = command.permissions
      } else entry.enabled = command.enabled
      catalog.revision++
      this.values.set(key(scope), {
        revision: catalog.revision,
        grants: catalog.entries.map(({ manifest, enabled, permissions }) => ({ id: manifest.id, enabled, permissions })),
      })
      return catalog
    })
    this.changed?.(scope, command.id)
    return result
  }

  enabled(scope: string, id: string): boolean {
    try { return this.resolve(id, this.read(scope)).enabled } catch { return false }
  }

  allowed(scope: string, id: string, permission: string | undefined): boolean {
    if (!permission) return false
    try {
      const entry = this.resolve(id, this.read(scope))
      return entry.enabled && entry.permissions.includes(permission)
    } catch {
      return false
    }
  }
}
