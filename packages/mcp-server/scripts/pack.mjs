// Stage the two host plugins with the exact session client used by this MCP package.
// Staging avoids modifying the user's source tree or relying on unpublished npm dependencies.
import { execFileSync } from 'node:child_process'
import { cpSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const server = join(root, 'packages/mcp-server')
const dest = process.argv[2] ? resolve(process.argv[2]) : join(root, 'output/solipaw-agent')
const scratch = mkdtempSync(join(tmpdir(), 'solipaw-bundle-'))
const importPath = '../../packages/mcp-server/src/session.js'
mkdirSync(dest, { recursive: true })
try {
  for (const id of ['mcp-server', 'deepseek-harness', 'pi']) {
    const source = id === 'mcp-server' ? server : join(root, 'integrations', id)
    const stage = join(scratch, id)
    mkdirSync(stage)
    copyFileSync(join(root, 'LICENSE'), join(stage, 'LICENSE'))
    const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'))
    for (const path of ['README.md', ...manifest.files]) cpSync(join(source, path), join(stage, path), { recursive: true })
    delete manifest.scripts
    if (id !== 'mcp-server') {
      const entry = join(stage, 'index.js')
      const code = readFileSync(entry, 'utf8')
      if (!code.includes(importPath)) throw new Error('Missing shared session import in ' + id)
      writeFileSync(entry, code.replace(importPath, './session.js'))
      copyFileSync(join(server, 'src/session.js'), join(stage, 'session.js'))
      manifest.files.push('session.js')
    }
    writeFileSync(join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    // All arguments are constants. Resolve the destination without shell interpolation.
    const result = execFileSync(npm, ['pack', '--json', '--ignore-scripts'], {
      cwd: stage, encoding: 'utf8', shell: process.platform === 'win32',
    })
    const [{ filename }] = JSON.parse(result)
    copyFileSync(join(stage, filename), join(dest, filename))
    console.log(join(dest, filename))
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
