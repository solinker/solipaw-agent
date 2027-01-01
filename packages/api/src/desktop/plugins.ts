import { oc } from '@orpc/contract'
import { z } from 'zod'

export const filePluginId = 'solipaw.file'
export const dataPluginId = 'solipaw.data'
export const browserPluginId = 'solipaw.browser'
export const pluginIdSchema = z.string().max(100).regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/)
const label = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}\p{Cf}]+$/u)
const permission = z.string().max(64).regex(/^[a-z][a-z0-9_.-]*$/)
const capability = z.strictObject({
  id: permission, name: label(64), description: label(1024), required: z.boolean(),
})
export const pluginManifestSchema = z.strictObject({
  format: z.literal(1), id: pluginIdSchema,
  version: z.string().regex(/^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/),
  name: label(64), author: label(64), description: label(1024), notice: label(1024).optional(),
  capabilities: z.array(capability).max(64)
    .refine(items => new Set(items.map(item => item.id)).size === items.length).readonly(),
})
// The host checks grants against the selected built-in manifest. Clients cannot register plugins.
export const pluginPermissionsSchema = z.array(permission).max(64).refine(values => new Set(values).size === values.length)
const entry = z.strictObject({
  manifest: pluginManifestSchema, enabled: z.boolean(), permissions: pluginPermissionsSchema,
})
const scope = z.string().min(1).max(128)
const revision = z.int().nonnegative()
const catalog = z.strictObject({ scope, revision, entries: z.array(entry) })
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('toggle'), id: pluginIdSchema, enabled: z.boolean() }),
  z.strictObject({ action: z.literal('grant'), id: pluginIdSchema, permissions: pluginPermissionsSchema }),
])
export const pluginChangeSchema = z.strictObject({ scope, revision, command })
export type PluginPermission = z.infer<typeof permission>
export type PluginEntry = z.infer<typeof entry>
export type PluginManifest = z.infer<typeof pluginManifestSchema>
export type PluginCatalog = z.infer<typeof catalog>
export type PluginCommand = z.infer<typeof command>
export type PluginChange = z.infer<typeof pluginChangeSchema>

export const pluginsContract = {
  list: oc.output(catalog),
  change: oc.input(pluginChangeSchema).output(catalog),
}
