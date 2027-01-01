import { aiCatalogSchema, aiProviderSchema, aiProtocolSchema, aiModelSchema } from '@solipaw/contracts/ai-catalog'
import { oc } from '@orpc/contract'
import { z } from 'zod'

const id = z.uuid()
const scope = z.string().min(1).max(128)
const modelId = z.string().trim().min(1).max(256).refine(value => !/\p{Cc}/u.test(value))
const baseURL = z.string().trim().min(1).max(2048)
const protocol = aiProtocolSchema.optional()
const details = {
  presetId: aiProviderSchema.shape.id.optional(),
  name: z.string().trim().min(1).max(100),
  models: z.array(modelId).min(1).max(500),
  systemPrompt: z.string().trim().max(32_000),
}

export const modelSelectionSchema = z.strictObject({ providerId: id, modelId })
export const modelProviderSchema = z.strictObject({ id, ...details, baseURL, protocol, hasKey: z.boolean(), authorized: z.literal(true).optional() })
export const modelCatalogSchema = z.strictObject({
  scope, providers: z.array(modelProviderSchema), defaultModel: modelSelectionSchema.nullable(),
  secretsAvailable: z.boolean(),
})
/** The key only travels into Core. Omit to keep the stored key, null to explicitly remove it. */
export const modelConnectionSchema = z.strictObject({
  scope, id: id.optional(), baseURL, protocol, authorization: id.optional(), apiKey: z.string().min(1).max(8192).nullable().optional(),
})
export const modelSaveSchema = modelConnectionSchema.extend({ ...details, defaultModel: modelId.optional() })

export type ModelSelection = z.infer<typeof modelSelectionSchema>
export type ModelProvider = z.infer<typeof modelProviderSchema>
export type ModelCatalog = z.infer<typeof modelCatalogSchema>
export type ModelConnection = z.infer<typeof modelConnectionSchema>
export type ModelSave = z.infer<typeof modelSaveSchema>

export const providerDirectorySchema = z.strictObject({
  catalog: aiCatalogSchema, source: z.enum(['bundled', 'cache']), checkedAt: z.int().nonnegative(),
  status: z.enum(['ready', 'offline', 'unconfigured', 'invalid']),
})
export type ProviderDirectoryState = z.infer<typeof providerDirectorySchema>

export const modelsContract = {
  authorizeOpenRouter: oc.input(z.strictObject({ scope })).output(z.strictObject({ authorization: id })),
  discardAuthorization: oc.input(z.strictObject({ scope, authorization: id })).output(z.void()),
  capabilities: oc.input(z.strictObject({ scope })).output(z.array(z.strictObject({
    providerId: id, models: z.array(aiModelSchema).max(500),
  }))),
  directory: oc.output(providerDirectorySchema),
  refreshDirectory: oc.input(z.strictObject({ force: z.boolean() })).output(providerDirectorySchema),
  list: oc.output(modelCatalogSchema),
  save: oc.input(modelSaveSchema).output(modelCatalogSchema),
  remove: oc.input(z.strictObject({ scope, id })).output(modelCatalogSchema),
  setDefault: oc.input(modelSelectionSchema.extend({ scope })).output(modelCatalogSchema),
  discover: oc.input(modelConnectionSchema).output(z.array(modelId).max(500)),
  test: oc.input(modelConnectionSchema.extend({ modelId })).output(z.strictObject({ ok: z.literal(true) })),
}
