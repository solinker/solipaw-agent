import { blob, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const secrets = sqliteTable('secrets', {
  scope: text('scope').notNull(),
  owner: text('owner').notNull(),
  name: text('name').notNull(),
  ciphertext: blob('ciphertext', { mode: 'buffer' }).notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (table) => [primaryKey({ columns: [table.scope, table.owner, table.name] })])

export const keyValues = sqliteTable('key_values', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull(),
})

export const LOCAL_DATABASE_VERSION = 40

export const LOCAL_DATABASE_DDL = `
CREATE TABLE secrets (
  scope TEXT NOT NULL,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  ciphertext BLOB NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (scope, owner, name)
);
CREATE TABLE key_values (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`
