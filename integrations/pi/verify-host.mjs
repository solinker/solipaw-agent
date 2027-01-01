import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent'

// --live operates only the caller's approved test tab and never prints page content.
const live = process.argv.includes('--live')
const button = process.env.SOLIPAW_TEST_BUTTON ?? 'Save'
const expected = process.env.SOLIPAW_TEST_EXPECT ?? 'Saved'
const root = mkdtempSync(join(tmpdir(), 'solipaw-pi-extension-'))
const agentDir = join(root, 'agent')
const cwd = join(root, 'workspace')
for (const folder of [agentDir, cwd]) mkdirSync(folder)
const token = randomBytes(32).toString('base64url')
const requests = []
const server = createServer(async (req, res) => {
  assert(req.headers.authorization === 'Bearer ' + token)
  assert.equal(req.url, '/v1/tool')
  let body = ''
  for await (const chunk of req) body += chunk
  const payload = JSON.parse(body)
  requests.push(payload)
  const text = payload.name === 'browser_snapshot' ? '- button "Save" [ref=e4]' : '- button "Saved" [ref=e5]'
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text }))
})
const settingsManager = SettingsManager.inMemory({ packages: [], defaultTools: [] })
const resourceLoader = new DefaultResourceLoader({
  cwd, agentDir, settingsManager, additionalExtensionPaths: [fileURLToPath(new URL('./index.js', import.meta.url))],
  noExtensions: true, noContextFiles: true, noSkills: true, noPromptTemplates: true, noThemes: true,
  disabledBuiltinExtensions: ['mcp', 'codemode', 'tool_search'],
})
const modelRuntime = await ModelRuntime.create({
  authPath: join(agentDir, 'auth.json'), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false,
})
let session
try {
  if (!live) {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    process.env.SOLIPAW_SESSION = server.address().port + '.' + token
  }
  assert(process.env.SOLIPAW_SESSION)
  await resourceLoader.reload()
  assert.deepEqual(resourceLoader.getExtensions().errors, [])
  assert.equal(resourceLoader.getExtensions().extensions.length, 1)
  assert.equal(process.env.SOLIPAW_SESSION, undefined)
  const names = ['click', 'hover', 'navigate', 'scroll', 'select_option', 'snapshot', 'type', 'wait_for'].map(name => 'solipaw_browser_' + name)
  const result = await createAgentSession({
    cwd, agentDir, resourceLoader, settingsManager, modelRuntime, sessionManager: SessionManager.inMemory(cwd),
    noTools: 'builtin', tools: names,
    excludeTools: ['read', 'bash', 'write', 'edit', 'ls', 'find', 'grep', 'powershell', 'mcp__*'],
  })
  session = result.session
  assert.deepEqual(result.extensionsResult.errors, [])
  assert.deepEqual(session.getActiveToolNames().sort(), names)
  const tool = name => session.agent.state.tools.find(tool => tool.name === 'solipaw_browser_' + name)
  const signal = globalThis.AbortSignal.timeout(live ? 250_000 : 5000)
  const snapshot = await tool('snapshot').execute('one', {}, signal)
  const line = snapshot.content[0].text.split('\n').find(line => line.includes('button ' + JSON.stringify(button) + ' [ref='))
  const target = line?.match(/\[ref=((?:f\d+)?e\d+)\]/)?.[1]
  assert(target, 'The test button must be present on the selected tab')
  const click = await tool('click').execute('two', { target }, signal)
  assert(click.content[0].text.includes(expected), 'The approved action did not return its expected result')
  if (!live) assert.deepEqual(requests, [
    { name: 'browser_snapshot', arguments: {} }, { name: 'browser_click', arguments: { target: 'e4' } },
  ])
  console.log('Pi SDK verified: extension discovery, eight tools, snapshot and click.')
} finally {
  session?.dispose()
  modelRuntime.dispose()
  if (server.listening) server.close()
  rmSync(root, { recursive: true, force: true })
}
