// A standalone adapter must not pull Playwright or the desktop into its runtime.
// Compare the advertised JSON shapes to the authoritative Pi tools in workspace tests.
import assert from 'node:assert/strict'
import test from 'node:test'
import { browserTools } from '../../browser-use/src/index.ts'
import { tools } from '../src/session.js'

function shape(schema) {
  return JSON.parse(JSON.stringify(schema, (name, value) => {
    if (name === 'description' || (name === 'required' && value.length === 0)) return undefined
    if (value?.enum?.every(option => typeof option === 'string')) return { type: 'string', ...value }
    return value
  }))
}

test('all external adapters advertise the same tool parameters as the desktop Pi plugin', async () => {
  assert.deepEqual(
    Object.fromEntries(tools.map(tool => [tool.name, shape(tool.inputSchema)])),
    Object.fromEntries((await browserTools()).map(tool => [tool.name, shape(tool.parameters)])),
  )
})
