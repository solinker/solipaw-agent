import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import * as schema from './schema'

export type LocalDatabase = BetterSQLite3Database<typeof schema> & { $client: Database.Database }

/** 保留原数据库供旧版资料恢复，新库只复制指纹浏览器所需的状态和密文。 */
function importBrowserState(target: Database.Database, source: Database.Database) {
  const has = source.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
  if (has.get('key_values')) {
    const entries = source.prepare(`
      SELECT key, value FROM key_values
      WHERE key IN ('browserKernel.development', 'browserKernel.widevine', 'browserKernel.autoUpdate', 'proxyPool.checkSettings')
        OR key GLOB 'device:*' OR key GLOB 'fingerprint:*'
        OR key GLOB 'config-sync-history:*' OR key GLOB 'config-sync-conflict:*'
    `)
    const insert = target.prepare('INSERT INTO key_values (key, value) VALUES (@key, @value)')
    for (const row of entries.iterate()) insert.run(row)
  }
  if (has.get('secrets')) {
    const entries = source.prepare(`
      SELECT scope, owner, name, ciphertext, created_at, updated_at FROM secrets
      WHERE scope = 'browserConnection' AND name = 'apiKey'
    `)
    const insert = target.prepare(`
      INSERT INTO secrets (scope, owner, name, ciphertext, created_at, updated_at)
      VALUES (@scope, @owner, @name, @ciphertext, @created_at, @updated_at)
    `)
    for (const row of entries.iterate()) insert.run(row)
  }
}

export function openLocalDatabase(directory: string): { db: LocalDatabase; rebuilt: boolean } {
  mkdirSync(directory, { recursive: true })
  const client = new Database(path.join(directory, 'browser.db'))
  let rebuilt = false
  try {
    const version = client.pragma('user_version', { simple: true }) as number
    if (version === 0) {
      const oldPath = path.join(directory, 'local.db')
      const source = existsSync(oldPath) ? new Database(oldPath, { readonly: true, fileMustExist: true }) : undefined
      try {
        client.transaction(() => {
          client.exec(schema.LOCAL_DATABASE_DDL)
          if (source) importBrowserState(client, source)
          client.pragma(`user_version = ${schema.LOCAL_DATABASE_VERSION}`)
        })()
        rebuilt = Boolean(source)
      } finally {
        source?.close()
      }
    } else if (version !== schema.LOCAL_DATABASE_VERSION) {
      throw new Error('本机数据库版本不受支持，请更新客户端。')
    }
    client.pragma('journal_mode = WAL')
    return { db: drizzle(client, { schema }), rebuilt }
  } catch (error) {
    client.close()
    throw error
  }
}
