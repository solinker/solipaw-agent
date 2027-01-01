import { createHash } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { lstat, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { tokenizer } from 'acorn'
import postcss from 'postcss'
import { parse as parseHTML } from 'parse5'
import semver from 'semver'
import { z } from 'zod'

const require = createRequire(import.meta.url)
const asar = require('@electron/asar')
const { Arch } = require('electron-builder')
export const distributionPolicy = z.strictObject({
  sourceMaps: z.boolean(),
  exclude: z.array(z.string().min(1)).min(1),
}).parse(JSON.parse(readFileSync(new URL('../distribution-policy.json', import.meta.url), 'utf8')))
export const distributionFilters = ['**/*', ...distributionPolicy.exclude.map((pattern) => `!${pattern}`)]
export const distributionAuditName = 'distribution-audit.json'
// Bind the receipt to both the configuration and the implementation of the check.
const policyHash = createHash('sha256').update(JSON.stringify(distributionPolicy))
  .update(readFileSync(new URL(import.meta.url), 'utf8').replaceAll('\r\n', '\n')).digest('hex')
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/)
const auditSchema = z.strictObject({
  format: z.literal(1), policyHash: digestSchema, version: z.string(), target: z.string(),
  files: z.array(z.strictObject({ name: z.string(), size: z.number().int().positive(), sha256: digestSchema })).min(1).max(16),
})
const installer = /\.(?:zip|dmg|exe|AppImage|deb|rpm)$/

function assertAllowed(name) {
  if (distributionPolicy.exclude.some((pattern) => path.posix.matchesGlob(name.replaceAll('\\', '/'), pattern)))
    throw new Error(`Distribution contains a forbidden file: ${name}`)
}

function assertNoInlineMap(name, text, css = false) {
  if (!/sourceMappingURL\s*=\s*data:/i.test(text)) return
  const check = (comment) => {
    if (/^\s*[#@]\s*sourceMappingURL\s*=\s*data:/i.test(comment))
      throw new Error(`Distribution contains an inline source map: ${name}`)
  }
  // Parse comments, not strings containing source-map examples or generator code.
  if (css) postcss.parse(text, { from: name, map: false }).walkComments((node) => check(node.text))
  else {
    const tokens = tokenizer(text, { ecmaVersion: 'latest', allowHashBang: true,
      onComment: (_block, comment) => check(comment) })
    while (tokens.getToken().type.label !== 'eof') { /* Read every actual comment. */ }
  }
}

const sourceMapSchema = z.union([
  z.object({ version: z.literal(3), sources: z.array(z.string().nullable()), mappings: z.string() }),
  z.object({ version: z.literal(3), sections: z.array(z.object({
    offset: z.object({ line: z.number().int().nonnegative(), column: z.number().int().nonnegative() }),
    map: z.record(z.string(), z.unknown()).optional(), url: z.string().optional(),
  }).refine((section) => section.map !== undefined || section.url !== undefined)).min(1) }),
])

function assertNoJSONMap(name, text) {
  let value
  try {
    // Source-map consumers also accept a BOM or the conventional XSSI prefix.
    value = JSON.parse(text.replace(/^\uFEFF/, '').replace(/^\)\]\}'[^\n]*\n/, ''))
  } catch { return } // Some dependency fixtures use .json for non-JSON text.
  if (sourceMapSchema.safeParse(value).success)
    throw new Error(`Distribution contains a JSON source map: ${name}`)
}

const textAsset = /\.(?:[cm]?js|css|html?|json)$/i
function auditTextAsset(name, bytes) {
  const text = bytes.toString('utf8')
  const extension = path.posix.extname(name).toLowerCase()
  if (extension === '.json') return assertNoJSONMap(name, text)
  if (extension === '.html' || extension === '.htm') {
    // HTML parsing distinguishes executable blocks from escaped examples and attributes.
    const pending = [parseHTML(text)]
    while (pending.length) {
      const node = pending.pop()
      if (node.tagName === 'script' || node.tagName === 'style') {
        const content = node.childNodes.filter((child) => child.nodeName === '#text').map((child) => child.value).join('')
        const label = `${name} <${node.tagName}>`
        if (node.tagName === 'script') {
          assertNoJSONMap(label, content)
          assertNoInlineMap(label, content)
        } else assertNoInlineMap(label, content, true)
      }
      for (const child of node.childNodes ?? []) pending.push(child)
      if (node.content) pending.push(node.content) // <template> has a separate document fragment.
    }
    return
  }
  assertNoInlineMap(name, text, extension === '.css')
}

/**
 * Every packaged package must find its declared dependencies the way Node resolves them, at a satisfying
 * version. electron-builder rebuilds node_modules rather than copying it, so a wrong or missing nested copy
 * only shows up as a startup crash on the user's machine.
 */
function assertDependenciesResolve(name, archive, members) {
  const files = new Set(members), problems = []
  const manifest = (directory) => JSON.parse(asar.extractFile(archive, path.join(directory, 'package.json')).toString('utf8'))
  const packages = members.flatMap((member) => {
    const match = /^((?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/@][^/]*)\/package\.json$/.exec(member)
    return match ? [match[1]] : []
  })
  for (const directory of ['', ...packages]) {
    const { dependencies = {}, optionalDependencies = {} } = manifest(directory)
    for (const [dependency, range] of Object.entries({ ...dependencies, ...optionalDependencies })) {
      let found
      for (let current = directory; ; current = path.posix.dirname(current)) {
        if (path.posix.basename(current) === 'node_modules') continue
        const candidate = `${current === '.' || !current ? '' : `${current}/`}node_modules/${dependency}`
        if (files.has(`${candidate}/package.json`)) { found = candidate; break }
        if (current === '.' || !current) break
      }
      if (!found) {
        if (dependency in optionalDependencies) continue
        problems.push(`${directory || '.'} requires ${dependency}@${range}, which is missing`)
        continue
      }
      const { version } = manifest(found)
      // Only registry ranges are comparable; workspace:, link:, npm: aliases and URLs are resolved by the installer.
      if (semver.validRange(range) && !semver.satisfies(version, range, { includePrerelease: true }))
        problems.push(`${directory || '.'} requires ${dependency}@${range}, but ${found} is ${version}`)
    }
  }
  if (problems.length)
    throw new Error(`Packaged dependencies do not resolve in ${name}:\n${problems.slice(0, 20).join('\n')}${problems.length > 20 ? `\n… ${problems.length - 20} more` : ''}`)
}

/** Scan the packaged tree, including ASAR contents and every extraResource. Never modify it. */
export async function auditDistribution(directory, expectedMainHash) {
  const root = await realpath(directory)
  let archives = 0
  async function walk(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name)
      const name = path.relative(root, file).split(path.sep).join('/')
      assertAllowed(name)
      if (entry.isSymbolicLink()) {
        const resolved = await realpath(file)
        const relative = path.relative(root, resolved)
        if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
          throw new Error(`Distribution link points outside the application: ${name}`)
        assertAllowed(relative)
        if (textAsset.test(name) && (await lstat(resolved)).isFile()) auditTextAsset(name, await readFile(resolved))
      } else if (entry.isDirectory()) await walk(file)
      else if (entry.isFile() && entry.name.endsWith('.asar')) {
        // ASAR caches headers by path. A second audit must observe newly written bytes.
        asar.uncache(file)
        if (entry.name === 'app.asar') {
          archives++
          if (expectedMainHash) {
            const { main } = JSON.parse(asar.extractFile(file, 'package.json').toString('utf8'))
            const hash = createHash('sha256').update(asar.extractFile(file, main)).digest('hex')
            if (hash !== expectedMainHash) throw new Error('Packaged main process differs from the desktop release build')
          }
        }
        const members = asar.listPackage(file).map((archived) => archived.replace(/^[/\\]/, ''))
        for (const member of members) {
          assertAllowed(member)
          const info = asar.statFile(file, member, false)
          if (info.link) {
            const target = path.posix.normalize(info.link.replaceAll('\\', '/'))
            if (target === '..' || target.startsWith('../') || path.posix.isAbsolute(target))
              throw new Error(`Invalid ASAR link: ${name}/${member}`)
            assertAllowed(target)
            if (textAsset.test(member) && !asar.statFile(file, member).files)
              auditTextAsset(`${name}/${member}`, asar.extractFile(file, member))
          } else if (!info.files) {
            if (member.endsWith('.asar')) throw new Error(`Nested ASAR cannot be audited: ${name}/${member}`)
            if (textAsset.test(member)) auditTextAsset(`${name}/${member}`, asar.extractFile(file, member))
          }
        }
        assertDependenciesResolve(name, file, members.map((member) => member.split(path.sep).join('/')))
      } else if (entry.isFile() && textAsset.test(entry.name)) auditTextAsset(name, await readFile(file))
      else if (!entry.isFile()) throw new Error(`Unsupported distribution entry: ${name}`)
    }
  }
  await walk(root)
  if (!archives) throw new Error('Distribution audit requires the packaged app.asar')
}

async function artifactDigest(file) {
  const details = await lstat(file)
  if (!details.isFile() || details.size <= 0) throw new Error(`Invalid distribution artifact: ${path.basename(file)}`)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return { name: path.basename(file), size: details.size, sha256: hash.digest('hex') }
}

/** Receipts come from the trusted build job; they are not code-signing attestations. */
export function createDistributionHooks(expectedMainHash) {
  const checked = new Map()
  return {
    async afterPack(context) {
      await rm(path.join(context.outDir, distributionAuditName), { force: true })
      await auditDistribution(context.appOutDir, expectedMainHash)
      checked.set(context.appOutDir, { directory: context.appOutDir,
        version: context.packager.appInfo.version, target: `${context.electronPlatformName}-${Arch[context.arch]}` })
    },
    async afterAllArtifactBuild(result) {
      const files = result.artifactPaths.filter((file) => installer.test(file))
      if (!files.length) return [] // --dir still passed the afterPack audit.
      if (checked.size !== 1) throw new Error('Build each release platform/architecture in its own audited output directory')
      const [{ directory, version, target }] = checked.values()
      await auditDistribution(directory, expectedMainHash)
      const report = auditSchema.parse({ format: 1, policyHash, version, target,
        files: await Promise.all(files.map(artifactDigest)) })
      await writeFile(path.join(result.outDir, distributionAuditName), JSON.stringify(report, null, 2) + '\n')
      return [] // CI transfers the receipt separately; never publish it as an updater artifact.
    },
  }
}

export async function validateDistributionAudit(folder, target, version, files) {
  const reportPath = path.join(folder, distributionAuditName)
  const details = await lstat(reportPath)
  if (!details.isFile() || details.size > 64 * 1024) throw new Error(`${target}: invalid distribution audit receipt`)
  const report = auditSchema.parse(JSON.parse(await readFile(reportPath, 'utf8')))
  if (report.policyHash !== policyHash || report.target !== target || report.version !== version)
    throw new Error(`${target}: stale or mismatched distribution audit policy/version/target`)
  const expected = files.filter(({ name }) => installer.test(name))
  if (report.files.length !== expected.length || new Set(report.files.map(({ name }) => name)).size !== expected.length ||
      expected.some((item) => !report.files.some((checked) => checked.name === item.name && checked.size === item.size && checked.sha256 === item.sha256)))
    throw new Error(`${target}: distribution audit does not match the installer bytes`)
}

// The build job checks the final files again before transferring them to Actions artifacts.
async function verifyLocalArtifacts() {
  if (process.argv.length > 3) throw new Error('Usage: distribution-audit.mjs [release-directory]')
  const folder = process.argv[2] ? path.resolve(process.argv[2]) : new URL('../release', import.meta.url)
  const root = await realpath(folder)
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const target = `${process.env.SOLIPAW_RELEASE_PLATFORM || process.platform}-${process.env.SOLIPAW_RELEASE_ARCH || process.arch}`
  const names = (await readdir(root)).filter((name) => installer.test(name))
  const files = await Promise.all(names.sort().map((name) => artifactDigest(path.join(root, name))))
  await validateDistributionAudit(root, target, version, files)
  for (const file of files)
    console.log(`${file.name}: ${(file.size / 1_000_000).toFixed(2)} MB`)
  console.log(`PASS distribution content audit and installer hashes for ${target}`)
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  void verifyLocalArtifacts().catch((error) => { console.error(error.message); process.exitCode = 1 })
}
