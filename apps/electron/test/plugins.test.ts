import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { call } from '@orpc/server'
import { browserPluginId as id, type PluginCommand } from '@solipaw/api/desktop'
import { browserToolPermission, browserTools } from '@solipaw/browser-use'
import { browserPlugin } from '../src/core/agent/browser'
import { AgentPlugins, type BuiltInPlugin } from '../src/core/agent/plugins'
import type { CoreServices } from '../src/core/router/base'
import { pluginsRouter } from '../src/core/router/plugins'
import { openLocalDatabase } from '../src/core/storage/db/database'
import { KeyValueRepository } from '../src/core/storage/repositories'

const scope = 'first'

const toolAllowed = (plugins: AgentPlugins, owner: string, tool: string) =>
  plugins.allowed(owner, id, tool === 'browser' ? 'read' : browserToolPermission(tool))

test('the browser manifest covers the permissions required by all registered tools', async () => {
  const capabilities = browserPlugin.manifest.capabilities.map(item => item.id)
  const required = (await browserTools(true)).map(tool => browserToolPermission(tool.name))
  assert.deepEqual(new Set(capabilities), new Set(required))
})

function fixture(t: TestContext, seed?: (values: KeyValueRepository) => void) {
  const directory = mkdtempSync(path.join(tmpdir(), 'solipaw-plugins-'))
  const changes: string[] = []
  let db = openLocalDatabase(directory).db
  let values = new KeyValueRepository(db)
  seed?.(values)
  const create = () => new AgentPlugins(values, [browserPlugin], owner => changes.push(owner))
  let plugins = create()
  t.after(() => {
    db.$client.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return {
    db, changes, get values() { return values },
    get plugins() { return plugins },
    change(command: PluginCommand, revision = plugins.list(scope).revision) {
      return plugins.change({ scope, revision, command })
    },
    restart() {
      db.$client.close()
      db = openLocalDatabase(directory).db
      values = new KeyValueRepository(db)
      plugins = create()
    },
  }
}

test('bundled tools use explicit, persistent, workspace-scoped permissions and toggles', t => {
  const f = fixture(t)
  const allowed = (name: string) => toolAllowed(f.plugins, scope, name)
  const reads = ['browser', 'browser_snapshot', 'browser_wait_for', 'browser_find', 'browser_extract']
  const interactions = ['browser_click', 'browser_hover', 'browser_type', 'browser_scroll', 'browser_select_option']
  assert([...reads, ...interactions, 'browser_navigate'].every(allowed))
  for (const unknown of ['browser_eval', 'constructor', 'toString', '__proto__']) assert(!allowed(unknown))
  f.change({ action: 'grant', id, permissions: ['read', 'navigate'] })
  assert(reads.every(allowed))
  assert(interactions.every(name => !allowed(name)))
  assert(allowed('browser_navigate'))
  f.change({ action: 'toggle', id, enabled: false })
  f.restart()
  assert(!allowed('browser'))
  assert(toolAllowed(f.plugins, 'second', 'browser_click'))
  f.change({ action: 'toggle', id, enabled: true })
  assert(!allowed('browser_click'))
  f.change({ action: 'grant', id, permissions: ['read', 'interact'] })
  f.restart()
  assert(interactions.every(allowed))
  assert(!allowed('browser_navigate'))
  assert.deepEqual(f.changes, Array(4).fill(scope))
})

test('only bundled browser grants are accepted, with no instruction or preference channel', t => {
  const f = fixture(t)
  const initial = f.plugins.list(scope)
  assert.deepEqual(initial.entries.map(item => item.manifest.id), [id])
  assert(!('readMemory' in pluginsRouter))
  for (const command of [
    { action: 'import', manifest: { kind: 'skill' }, permissions: ['instructions'] },
    { action: 'memory', id: 'solipaw.memory', text: 'notes' },
    { action: 'install', id: 'solipaw.summary', permissions: ['read'] },
    { action: 'toggle', id: 'solipaw.table', enabled: true },
    { action: 'grant', id, permissions: ['navigate'] },
    { action: 'grant', id, permissions: ['read', 'memory'] },
    { action: 'grant', id, permissions: ['read', 'read'] },
    { action: 'grant', id, permissions: ['read'], instructions: 'notes' },
    { action: 'install', id, permissions: ['read'] },
    { action: 'remove', id },
  ]) assert.throws(() => f.change(command as PluginCommand), /无效/)
  assert.deepEqual(f.changes, [])
  assert.deepEqual(f.plugins.list(scope), initial)
})

test('one-time import preserves only valid browser grants, including opt-outs, without mutating old data', t => {
  const restricted = { id, enabled: false, permissions: ['read'] }
  const retired = { id: 'example.notes', enabled: true, permissions: ['instructions'], local: { instructions: 'private' } }
  const mixed = { revision: 4, installed: [retired, restricted] }
  const f = fixture(t, values => {
    values.set('agentPlugins:' + scope, mixed)
    values.set('agentMemory:' + scope, 'private')
    values.set('agentPlugins:uninstalled', { revision: 2, installed: [retired] })
    values.set('agentPlugins:active', { revision: 5, installed: [{ ...restricted, enabled: true }, retired] })
    values.set('agentPlugins:invalid', { revision: 1, installed: [{ id, enabled: true, permissions: ['interact'] }] })
    values.set('agentPlugins:duplicate', { revision: 1, installed: [restricted, restricted] })
    values.set('agentPlugins:corrupt', { installed: null })
  })
  const catalog = f.plugins.list(scope)
  assert.equal(catalog.revision, 4)
  assert.equal(catalog.entries.length, 1)
  assert.equal(catalog.entries[0].enabled, false)
  assert.deepEqual(catalog.entries[0].permissions, ['read'])
  assert(!JSON.stringify(catalog).includes('private'))
  assert.deepEqual(f.values.get('agentPlugins:' + scope), mixed)
  assert.equal(f.values.get('agentMemory:' + scope), 'private')
  for (const owner of ['uninstalled', 'invalid', 'duplicate', 'corrupt'])
    assert(!f.plugins.enabled(owner, id))
  assert(toolAllowed(f.plugins, 'active', 'browser_snapshot'))
  assert(!toolAllowed(f.plugins, 'active', 'browser_click'))
  f.change({ action: 'toggle', id, enabled: true })
  f.restart()
  assert(toolAllowed(f.plugins, scope, 'browser_snapshot'))
  assert(!toolAllowed(f.plugins, scope, 'browser_navigate'))
  assert.equal(f.plugins.list(scope).revision, 5)
})

test('failed writes roll back and unreadable permissions fail closed', t => {
  const f = fixture(t)
  f.change({ action: 'grant', id, permissions: ['read'] })
  f.db.$client.exec("CREATE TRIGGER fail_update BEFORE UPDATE ON key_values BEGIN SELECT RAISE(FAIL,'interrupted'); END")
  assert.throws(() => f.change({ action: 'grant', id, permissions: ['read', 'interact'] }))
  assert(!toolAllowed(f.plugins, scope, 'browser_click'))
  assert.deepEqual(f.changes, [scope])
  f.db.$client.exec('DROP TRIGGER fail_update')
  f.values.set('pluginGrants:' + scope, { revision: 1, grants: [{ id, enabled: true, permissions: ['interact'] }] })
  assert(!toolAllowed(f.plugins, scope, 'browser'))
  assert(!toolAllowed(f.plugins, scope, 'browser_click'))
  assert.throws(() => f.plugins.list(scope), /无效/)
})

test('the oRPC plugin router rejects previous workspace permission requests', async t => {
  const { plugins } = fixture(t)
  let owner = 'local'
  const context = { plugins, workspace: { owner: async () => owner } } as unknown as CoreServices
  const { scope, revision } = await call(pluginsRouter.list, undefined, { context })
  const change = { scope, revision, command: { action: 'grant', id, permissions: ['read'] } satisfies PluginCommand }
  owner = 'account'
  await assert.rejects(call(pluginsRouter.change, change, { context }), /工作空间/)
  owner = 'local'
  assert.equal((await call(pluginsRouter.change, change, { context })).revision, 1)
  await assert.rejects(call(pluginsRouter.change, change, { context }), /已更新/)
})

test('OCR and screenshot grants require separate opt-ins; neither migrates from old permissions', t => {
  const f = fixture(t, values => values.set('agentPlugins:' + scope, {
    revision: 5, installed: [{ id, enabled: true, permissions: ['read', 'ocr', 'screenshot'] }],
  }))
  for (const owner of [scope, 'clean']) {
    assert(toolAllowed(f.plugins, owner, 'browser_find'))
    assert(!toolAllowed(f.plugins, owner, 'browser_ocr'))
    assert(!toolAllowed(f.plugins, owner, 'browser_screenshot'))
  }
  f.change({ action: 'grant', id, permissions: ['read', 'ocr'] })
  f.restart()
  assert(toolAllowed(f.plugins, scope, 'browser_ocr'))
  assert(!toolAllowed(f.plugins, scope, 'browser_screenshot'))
  f.change({ action: 'grant', id, permissions: ['read', 'screenshot'] })
  assert(!toolAllowed(f.plugins, scope, 'browser_ocr'))
  assert(toolAllowed(f.plugins, scope, 'browser_screenshot'))
  assert(!toolAllowed(f.plugins, 'clean', 'browser_screenshot'))
})

test('built-ins isolate grants by plugin ID, including identical names and no-permission utilities', t => {
  const { values } = fixture(t)
  const device: BuiltInPlugin = {
    manifest: { id: 'test.device', format: 1, name: 'Device', author: 'Test', version: '1.0.0', description: 'Test device',
      capabilities: [
        { id: 'read', required: false, name: 'Read', description: 'Device information' },
        { id: 'swipe', required: false, name: 'Swipe', description: 'Device touch' },
      ] },
    permissions: [], enabled: false,
  }
  const utility = { ...device, manifest: { ...device.manifest, id: 'test.utility', capabilities: [] }, enabled: true }
  const changed: string[] = []
  const catalog = new AgentPlugins(values, [device, browserPlugin, utility], (_, id) => changed.push(id))
  const other = device.manifest.id
  assert.deepEqual(catalog.list(scope).entries.map(row => row.manifest.id), [other, id, utility.manifest.id])
  assert(catalog.enabled(scope, utility.manifest.id))
  assert(!catalog.allowed(scope, other, 'read'))
  assert(catalog.allowed(scope, id, 'read'))
  const update = (command: PluginCommand) => catalog.change({ scope, revision: catalog.list(scope).revision, command })
  assert.throws(() => update({ action: 'grant', id: other, permissions: ['navigate'] }), /无效/)
  assert.throws(() => update({ action: 'grant', id, permissions: ['read', 'swipe'] }), /无效/)
  assert.throws(() => update({ action: 'grant', id: utility.manifest.id, permissions: ['read'] }), /无效/)
  assert.throws(() => new AgentPlugins(values, [device, device]), /无效/)
  assert.throws(() => new AgentPlugins(values, [{ ...browserPlugin, permissions: [] }]), /无效/)
  update({ action: 'grant', id: other, permissions: ['swipe'] })
  assert(!catalog.allowed(scope, other, 'swipe'))
  update({ action: 'toggle', id: other, enabled: true })
  assert(catalog.allowed(scope, other, 'swipe'))
  assert(!catalog.allowed(scope, other, 'read'))
  assert(!catalog.allowed(scope, id, 'swipe'))
  update({ action: 'toggle', id, enabled: false })
  const reopened = new AgentPlugins(values, [browserPlugin, utility, device])
  assert(!reopened.allowed(scope, id, 'read'))
  assert(reopened.allowed(scope, other, 'swipe'))
  assert(!reopened.allowed('second', other, 'swipe'))
  assert.deepEqual(changed, [other, other, id])
  assert(!JSON.stringify(values.get('pluginGrants:' + scope)).includes('Device'))
})

test('latest workspace settings override prior browser opt-ins and import exactly once', t => {
  const active = { id, enabled: true, permissions: ['read', 'ocr'] }
  const f = fixture(t, values => {
    values.set('agentPlugins:' + scope, { revision: 3, installed: [active] })
    values.set('browserPlugins:' + scope, { revision: 4, installed: [] })
    values.set('browserPlugins:newer', { revision: 7, installed: [active] })
    values.set('browserPlugins:malformed', { revision: 7, installed: [active, { id: 'test.other' }] })
  })
  assert.equal(f.plugins.list(scope).revision, 4)
  assert(!f.plugins.enabled(scope, id))
  assert(!f.plugins.enabled('malformed', id))
  assert(f.plugins.allowed('newer', id, 'ocr'))
  assert(!f.plugins.allowed('newer', id, 'screenshot'))
  f.values.set('browserPlugins:' + scope, { revision: 5, installed: [active] })
  f.restart()
  assert(!f.plugins.enabled(scope, id))
  f.change({ action: 'toggle', id, enabled: true })
  assert(f.plugins.allowed(scope, id, 'read'))
  assert(!f.plugins.allowed(scope, id, 'ocr'))
  assert(!f.plugins.allowed(scope, id, 'navigate'))
})
