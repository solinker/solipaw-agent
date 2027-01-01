import { collect } from './collect.js'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { toolSchema } from './define.js'
import { chatSnapshot, snapshot } from './snapshot.js'
import { navigate } from './navigate.js'
import { click } from './click.js'
import { hover } from './hover.js'
import { waitFor } from './wait.js'
import { typeText } from './type.js'
import { selectOption } from './select.js'
import { scroll } from './scroll.js'
import { find } from './find.js'
import { extract } from './extract.js'
import { ocr, screenshot } from './visual.js'

const base = [snapshot, navigate, click, hover, waitFor, typeText, selectOption, scroll] as const
const definitions = [...base, find, extract, ocr, screenshot, collect] as const
export const isQuery = (name: string) => name === find.name || name === extract.name
export const isVisual = (name: string) => name === ocr.name || name === screenshot.name
export const isBase = (name: string) => base.some(tool => tool.name === name)

export type BrowserToolName = typeof definitions[number]['name']
type Declaration = Pick<AgentTool, 'name' | 'label' | 'description' | 'parameters'>
export const collectTool = collect.name
export const snapshotTool = snapshot.name
export const navigateTool = navigate.name
export const isEntry = (name: string) => name === snapshotTool || name === navigateTool

const permissions = new Map<string, typeof definitions[number]['permission']>(
  definitions.map(tool => [tool.name, tool.permission]),
)
export const browserToolPermission = (name: string) => permissions.get(name)

// The host can read the manifest and permissions synchronously. Load Pi's ESM-only
// schema library just once, when a caller actually needs the tool declarations.
async function compileTools() {
  const schema = toolSchema(await import('@earendil-works/pi-schema'))
  const tools = definitions.map(tool => tool.build(schema))
  return {
    base: tools.filter(tool => isBase(tool.declaration.name)),
    extended: tools.map(tool => tool.declaration.name === snapshotTool ? chatSnapshot.build(schema) : tool),
  }
}
export type ToolRegistry = Awaited<ReturnType<typeof compileTools>>['extended']
let compiled: ReturnType<typeof compileTools> | undefined
export async function registry(extended = false) {
  const tools = await (compiled ??= compileTools())
  return extended ? tools.extended : tools.base
}

export async function browserTools(extended = false): Promise<Declaration[]> {
  // Each host can normalize its own schemas without changing future declarations or validators.
  return structuredClone((await registry(extended)).map(tool => tool.declaration))
}
