import { oc } from '@orpc/contract'
import { z } from 'zod'

const scope = z.string().min(1).max(128)
const local = z.enum(['chrome', 'edge', 'chromium'])
const provider = z.enum(['adspower', 'bitbrowser'])
const endpoint = z.string().trim().min(1).max(256)
export const chatBrowserProfileSchema = z.strictObject({
  id: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  name: z.string().trim().min(1).max(256),
  number: z.string().max(80),
  group: z.string().max(256),
})
const label = z.string().trim().min(1).max(100).optional()
const settings = z.strictObject({
  id: z.uuid().optional(), provider, endpoint, name: label,
  apiKey: z.string().trim().regex(/^[\x21-\x7e]{1,2048}$/).optional(),
})
export const chatConnectionSchema = z.strictObject({
  id: z.uuid(), provider, endpoint, name: label, hasKey: z.boolean(),
})
const choices = z.strictObject({
  local: z.array(local), connections: z.array(chatConnectionSchema),
})

// The built-in browser continues to use the workspace's profileId. Other targets never carry secrets.
export const chatBrowserTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('local'), browser: local }),
  z.strictObject({ kind: z.literal('connection'), connectionId: z.uuid(), profile: chatBrowserProfileSchema }),
])
export type ChatBrowserTarget = z.infer<typeof chatBrowserTargetSchema>
export type ChatBrowserChoices = z.infer<typeof choices>
export type ChatBrowserSettings = z.infer<typeof settings>
export type ChatConnection = z.infer<typeof chatConnectionSchema>
export type ChatBrowserProfile = z.infer<typeof chatBrowserProfileSchema>

export function chatBrowserKey(target?: ChatBrowserTarget) {
  return !target ? 'builtin' : target.kind === 'local' ? 'local:' + target.browser
    : 'connection:' + target.connectionId + ':' + target.profile.id
}

export const chatBrowserContract = {
  browsers: oc.input(z.strictObject({ scope })).output(choices),
  browserProfiles: oc.input(z.strictObject({ scope, settings, page: z.int().min(0).max(10000) }))
    .output(z.strictObject({ profiles: z.array(chatBrowserProfileSchema).max(50), hasMore: z.boolean() })),
  saveBrowser: oc.input(z.strictObject({ scope, settings })).output(chatConnectionSchema),
  removeBrowser: oc.input(z.strictObject({ scope, id: z.uuid() })).output(z.void()),
}
