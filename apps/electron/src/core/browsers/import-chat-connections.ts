import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { scopeOf } from '../ai/scope'
import type { KeyValueRepository, SecretRepository } from '../storage/repositories'
import { apiOrigin } from './chat-providers'
import type { ChatBrowsers } from './chat-browsers'

const provider = z.enum(['adspower', 'bitbrowser'])
const entry = z.object({
  id: z.uuid(), name: z.string(), provider,
  details: z.object({ provider, endpoint: z.string(), apiKey: z.never().optional() }),
})
const file = z.object({
  version: z.literal(4), owners: z.record(z.string(), z.object({ connections: z.array(z.unknown()) })),
})

// Upgraded desktops already have the previous encrypted slots in browser.db. Copy only this
// account's service registrations once. Do not restore old task bindings or modify the source file.
export async function importChatConnections(directory: string, scope: string, values: KeyValueRepository,
  secrets: SecretRepository, browsers: ChatBrowsers) {
  const marker = 'chatBrowserImport:' + scope
  if (!secrets.available || values.get(marker) || scope === scopeOf('local')) return
  const raw = await readFile(path.join(directory, 'browser-settings.v4.json'), 'utf8').catch(() => null)
  if (!raw) return
  let data: z.infer<typeof file>
  try {
    data = file.parse(JSON.parse(raw))
  } catch {
    return
  }
  const owner = Object.keys(data.owners).find(id => scopeOf(id) === scope)
  if (!owner || values.get(marker)) return
  const existing = browsers.choices(scope).connections
  values.transaction(() => {
    // v4 appended a new row on each edit. Use the most recent registration for each service.
    for (const value of data.owners[owner].connections.toReversed()) {
      const parsed = entry.safeParse(value)
      if (!parsed.success || parsed.data.provider !== parsed.data.details.provider) continue
      const { id, name, provider, details } = parsed.data
      let endpoint: string
      let apiKey: string | null
      try {
        endpoint = apiOrigin(details.endpoint)
        apiKey = secrets.get(id)
      } catch {
        continue
      }
      if (existing.some(item => item.provider === provider && item.endpoint === endpoint)) continue
      if (apiKey && !/^[\x21-\x7e]{1,2048}$/.test(apiKey)) continue
      existing.push(browsers.save(scope, { name: name.trim().slice(0, 100) || undefined, provider, endpoint, apiKey: apiKey ?? undefined }))
    }
    values.set(marker, true)
  })
}
