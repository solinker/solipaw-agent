import { z } from 'zod'

/** Business records use server-generated UUIDs; runs and messages use client-generated IDs for offline upload. */
export const idSchema = z.uuid()
export type Id = z.infer<typeof idSchema>

/** ISO 8601 with offset; the server always returns UTC (`toISOString`). */
export const timestampSchema = z.iso.datetime({ offset: true })

export const nameSchema = z.string().trim().min(1).max(200)

/** Opaque cursor, returned as `nextCursor` and passed back unchanged. */
export const cursorSchema = z.string().min(1).max(200)

export const pageInputShape = {
  cursor: cursorSchema.optional(),
  limit: z.number().int().min(1).max(200).optional(),
}

export const pageOf = <T extends z.ZodType>(item: T) =>
  z.strictObject({ items: z.array(item), nextCursor: cursorSchema.nullable() })

export const byIdInput = z.strictObject({ id: idSchema })
export const removedOutput = z.strictObject({ removed: z.literal(true) })

/** JSON object written by the desktop (event data, dataset rows). */
export const jsonObjectSchema = z.record(z.string().max(200), z.json())
export type JsonObject = z.infer<typeof jsonObjectSchema>
