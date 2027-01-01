/**
 * Prints the SQL Drizzle would run to make DATABASE_URL match the Payload config, limited to
 * Payload-managed tables (private solinker_* tables are invisible to Payload). Development aid
 * for writing migrations; it never applies anything. Usage: node --import tsx scripts/payload-schema-diff.ts [out.json]
 */
import { writeFile } from 'node:fs/promises'
import { getPayload } from 'payload'

const { default: config } = await import('../src/payload.config')
const payload = await getPayload({ config })
try {
  const adapter = payload.db as unknown as {
    requireDrizzleKit(): { pushSchema: (...args: unknown[]) => Promise<{ statementsToExecute: string[]; warnings: string[] }> }
    schema: unknown; drizzle: unknown; tables: Record<string, unknown>
  }
  const { pushSchema } = adapter.requireDrizzleKit()
  const result = await pushSchema(adapter.schema, adapter.drizzle, ['public'], Object.keys(adapter.tables), undefined)
  const output = JSON.stringify({ warnings: result.warnings, statements: result.statementsToExecute }, null, 2)
  if (process.argv[2]) await writeFile(process.argv[2], output + '\n')
  else console.log(output)
} finally {
  await payload.destroy()
  process.exit(0)
}
