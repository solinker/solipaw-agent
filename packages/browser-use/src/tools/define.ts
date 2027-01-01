import type { Schema, Static } from '@earendil-works/pi-schema'

export type BrowserPermission = 'read' | 'navigate' | 'interact' | 'screenshot' | 'ocr'

export interface Command {
  name: string
  args: Record<string, unknown>
  description: string
  target?: string
  view?: { within?: string; offset?: number }
}

type PiSchema = typeof import('@earendil-works/pi-schema')
type ToolSchema = PiSchema & { target: Schema<string> }

export function toolSchema(schema: PiSchema): ToolSchema {
  const target = schema.str({
    pattern: '^(?:f[0-9]+)?e[0-9]+$', maxLength: 24,
    description: 'Exact ref from the latest browser_snapshot, e.g. e4 or f2e4.',
  })
  return { ...schema, target }
}

export interface ToolDefinition<Name extends string> {
  name: Name
  permission: BrowserPermission
  build(schema: ToolSchema): {
    declaration: { name: Name; label: string; description: string; parameters: Schema }
    prepare(input: unknown): Command
  }
}

export const invalid = () => new Error('浏览器工具参数无效。')

// Use the very same schema for the Pi declaration and the dispatch boundary (including external calls).
export function defineTool<Name extends string, S extends Schema>(definition: {
  name: Name
  permission: BrowserPermission
  label: string
  description: string
  parameters(schema: ToolSchema): S
  command(input: Static<S>): Omit<Command, 'name'> & { name?: string }
}): ToolDefinition<Name> {
  const { name, label, description, parameters, permission, command } = definition
  return {
    name, permission,
    build(schema: ToolSchema) {
      const params = parameters(schema)
      const validator = schema.compile(params)
      return {
        declaration: { name, label, description, parameters: params },
        prepare(input: unknown): Command {
          if (!validator.check(input)) throw invalid()
          return { name, ...command(input) }
        },
      }
    },
  }
}
