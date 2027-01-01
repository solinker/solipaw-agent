// Optional integration probe. No coding-agent dependency is added to the desktop application.
//   pnpm --filter @solipaw/browser-use build
//   prefix=$(mktemp -d)
//   npm install --prefix "$prefix" --ignore-scripts --no-audit --no-fund --no-save @earendil-works/pi-coding-agent@1.12.0
//   node packages/browser-use/test/verify-pi-host.mjs "$prefix"
// The SDK runs in a fresh child with no inherited credentials or workspace configuration.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const names = [
  'browser_click', 'browser_hover', 'browser_navigate', 'browser_scroll', 'browser_select_option', 'browser_snapshot', 'browser_type', 'browser_wait_for',
]

export async function verify(sdkURL) {
  const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import(sdkURL)
  const { BrowserUseSession } = await import('../dist/index.js')
  const cwd = process.cwd()
  const agentDir = process.env.PI_CODING_AGENT_DIR
  const context = {}
  const page = Object.assign(new EventEmitter(), {
    isClosed: () => false, context: () => context, url: () => 'https://example.invalid/',
  })
  let requested
  const browser = new BrowserUseSession()
  const plugin = await browser.activate({
    context, page,
    async run(action) {
      requested = action.name
      throw new Error('Host denied permission')
    },
  })

  const settingsManager = SettingsManager.inMemory({ packages: [], defaultTools: [] })
  const resourceLoader = new DefaultResourceLoader({
    cwd, agentDir, settingsManager, extensionFactories: [plugin.register], systemPrompt: plugin.instructions,
    noExtensions: true, noContextFiles: true, noSkills: true, noPromptTemplates: true, noThemes: true,
    disabledBuiltinExtensions: ['mcp', 'codemode', 'tool_search'],
  })
  const modelRuntime = await ModelRuntime.create({
    authPath: join(agentDir, 'auth.json'), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false,
  })
  let session
  try {
    await resourceLoader.reload()
    assert.deepEqual(resourceLoader.getExtensions().errors, [])
    assert.equal(resourceLoader.getExtensions().extensions.length, 1)
    assert.deepEqual(resourceLoader.getAgentsFiles().agentsFiles, [])
    const result = await createAgentSession({
      cwd, agentDir, resourceLoader, settingsManager, modelRuntime, sessionManager: SessionManager.inMemory(cwd),
      noTools: 'builtin', tools: names,
      excludeTools: ['read', 'bash', 'write', 'edit', 'ls', 'find', 'grep', 'powershell', 'mcp__*'],
    })
    session = result.session
    assert.deepEqual(result.extensionsResult.errors, [])
    assert.deepEqual(session.getActiveToolNames().sort(), names)
    assert.deepEqual(session.getAllTools().map(tool => tool.name).sort(), names)
    const tools = session.agent.state.tools
    assert.deepEqual(tools.map(tool => tool.name).sort(), names)
    const snapshot = tools.find(tool => tool.name === 'browser_snapshot')
    await assert.rejects(snapshot.execute('test', {}, new globalThis.AbortController().signal), /Host denied permission/)
    assert.equal(requested, 'browser_snapshot')
    console.log('Pi Coding Agent SDK 1.12.0 registered only the eight SoliPaw tools and honored the host denial.')
  } finally {
    session?.dispose()
    modelRuntime.dispose()
    await browser.close()
  }
}

if (import.meta.main) {
  assert(process.argv[2], 'Pass a temporary npm prefix containing @earendil-works/pi-coding-agent@1.12.0')
  const sdk = resolve(process.argv[2], 'node_modules/@earendil-works/pi-coding-agent')
  assert.equal(JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8')).version, '1.12.0')
  const temp = mkdtempSync(join(tmpdir(), 'solipaw-pi-probe-'))
  try {
    const home = join(temp, 'home')
    const agentDir = join(temp, 'agent')
    const cwd = join(temp, 'workspace')
    for (const directory of [home, agentDir, cwd]) mkdirSync(directory)
    execFileSync(process.execPath, [
      '--input-type=module', '--eval', 'await (await import(process.argv[1])).verify(process.argv[2])',
      import.meta.url, pathToFileURL(join(sdk, 'dist/index.js')).href,
    ], {
      cwd, stdio: 'inherit', timeout: 30_000,
      env: {
        HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp, PI_CODING_AGENT_DIR: agentDir,
        PI_OFFLINE: '1', DO_NOT_TRACK: '1', XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'),
      },
    })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
