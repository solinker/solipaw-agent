// Checks the markdown that agents read: relative links, repo paths, pnpm
// commands, and the always-loaded context budget.
// Directories must be written with a trailing slash so they can be checked.
// Run: node scripts/check-agent-docs.mjs   (wired into `pnpm lint`)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'))
// Check the working tree, including untracked files during moves and source archives without Git.
const files = fs.globSync([
  '*.md', 'docs/**/*.md', 'deploy/cloud/README.md', '.agents/skills/**/*.md',
  'apps/*/*.md', 'apps/cloud/admin/*.md', 'packages/*/*.md',
  '{apps,packages,tools,deploy}/*/package.json', 'apps/cloud/admin/package.json',
], { cwd: root }).map(file => file.split(path.sep).join('/'))

// Read at session start (root plus the directories agents enter).
const ALWAYS_LOADED = ['AGENTS.md', ...files.filter(f => /^apps\/(?:cloud(?:\/admin)?|electron)\/AGENTS\.md$/.test(f))]
// Bytes allowed for ALWAYS_LOADED. Raise it only with a reason in the commit.
const CONTEXT_BUDGET = 10500

// Markdown that agents are told to read. Product runtime prompts and site
// skills are product inputs (checked by the authoring eval) and are excluded,
// as is `.agents/skills/payload/reference`, which is vendored upstream docs.
const SCOPE = /^((AGENTS|CLAUDE|DESIGN|README|README\.zh-CN|CONTRIBUTING|SECURITY)\.md|docs\/.+\.md|deploy\/cloud\/README\.md|apps\/[^/]+\/(?:admin\/)?(AGENTS|CLAUDE|README)\.md|packages\/[^/]+\/(AGENTS|CLAUDE|README|[A-Z_]+)\.md|\.agents\/skills\/(?!payload\/reference\/).+\.md)$/
const docs = files.filter((f) => SCOPE.test(f) && fs.existsSync(path.join(root, f)))

const PATH_ROOTS = ['apps/', 'packages/', 'docs/', 'deploy/', 'tools/', 'site-skills/', '.agents/', '.claude/', '.github/', 'legacy/', 'scripts/']
const PNPM_BUILTINS = new Set(['exec', 'install', 'i', 'add', 'remove', 'run', 'dlx', 'why', 'store', 'update', 'up', 'link', 'list', 'publish', 'version', 'outdated', 'filter'])
const rootPkg = readJson('package.json')
const rootBins = new Set([...Object.keys(rootPkg.devDependencies ?? {}), ...Object.keys(rootPkg.dependencies ?? {})])
const rootScripts = new Set(Object.keys(rootPkg.scripts ?? {}))
const workspaces = new Map()
for (const f of files.filter((x) => /^(apps|packages|tools|deploy)\/[^/]+\/(?:admin\/)?package\.json$/.test(x))) {
  const p = readJson(f)
  if (p.name) workspaces.set(p.name, new Set(Object.keys(p.scripts ?? {})))
}

const failures = []
const fail = (file, line, msg) => failures.push(`${file}:${line}: ${msg}`)
const placeholder = (t) => /\.\.\.|…|[<>{}*]/.test(t)
const exists = (p) => fs.existsSync(path.resolve(root, p))

const checkCommand = (file, n, filter, script) => {
  if (!script || script.startsWith("-") || /^[\d.]+$/.test(script) || placeholder(script) || PNPM_BUILTINS.has(script)) return
  if (filter) {
    const scripts = workspaces.get(filter)
    if (!scripts) return fail(file, n, `unknown workspace \`${filter}\``)
    if (!scripts.has(script)) fail(file, n, `\`${filter}\` has no script \`${script}\``)
    return
  }
  if (!rootScripts.has(script) && !rootBins.has(script)) fail(file, n, `no root script or bin \`pnpm ${script}\``)
}

for (const file of docs) {
  const lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n')
  const dir = path.dirname(file)
  lines.forEach((line, i) => {
    const n = i + 1
    if (/[（(]已不存在[）)]/.test(line)) fail(file, n, 'remove the stale reference or replace it with a current one')
    for (const m of line.matchAll(/\]\((?:<([^>]+)>|([^)\s]+))\)?/g)) {
      const target = (m[1] ?? m[2]).split('#')[0]
      if (!target || /^(https?:|mailto:)/.test(target)) continue
      if (!exists(path.normalize(path.join(dir, target)))) fail(file, n, `broken link ${target}`)
    }
    for (const m of line.matchAll(/`([^`\s]+)`/g)) {
      const raw = m[1]
      const ws = /^(@[\w-]+\/[\w-]+) ([\w:.-]+)$/.exec(raw)
      if (ws) { if (workspaces.has(ws[1])) checkCommand(file, n, ws[1], ws[2]); continue }
      const t = raw.replace(/:\d+(-\d+)?$/, '').replace(/\(\d+,\d+\)$/, '').replace(/#.*$/, '')
      if (!PATH_ROOTS.some((r) => t.startsWith(r)) || placeholder(t)) continue
      const isFile = /\.[a-z0-9]+$/i.test(t)
      if (!isFile && !t.endsWith('/')) continue
      if (!exists(t)) fail(file, n, `missing path \`${raw}\``)
    }
    for (const m of line.matchAll(/pnpm (?:--filter (@?[\w/.-]+) )?([\w:.-]+)/g)) {
      checkCommand(file, n, m[1] ?? null, m[2])
    }
  })
}

for (const f of ALWAYS_LOADED) {
  if (!fs.existsSync(path.join(root, f))) fail(f, 0, 'always-loaded file is missing')
}
const loadedBytes = ALWAYS_LOADED.reduce((s, f) => s + (fs.existsSync(path.join(root, f)) ? fs.statSync(path.join(root, f)).size : 0), 0)
if (loadedBytes > CONTEXT_BUDGET) fail('AGENTS.md', 0, `always-loaded instructions are ${loadedBytes} bytes, budget ${CONTEXT_BUDGET}`)
if (failures.length) {
  console.error(failures.join('\n'))
  console.error(`\n${failures.length} problem(s) in ${docs.length} agent-facing files`)
  process.exit(1)
}
console.log(`agent docs ok: ${docs.length} files, always-loaded ${loadedBytes}/${CONTEXT_BUDGET} bytes`)
