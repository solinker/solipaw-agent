import { readFileSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const require = createRequire(import.meta.url)
const config = JSON.parse(readFileSync(resolve('tsconfig.json'), 'utf8'))
if (config.compilerOptions?.outDir !== 'dist') throw new Error('Package build requires outDir=dist')

async function files(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const result = []
  for (const entry of entries) {
    const relative = join(prefix, entry.name)
    if (entry.isDirectory()) result.push(...await files(join(directory, entry.name), relative))
    else result.push(relative)
  }
  return result
}

const workspace = resolve('.')
const output = resolve('dist')
// A sibling directory keeps generated source-map paths valid. Leave the last
// successful outputs available to a running Cloud server throughout compilation.
const staging = await mkdtemp(join(workspace, '.dist-build-'))
if (dirname(staging) !== workspace || dirname(output) !== workspace)
  throw new Error('Package build paths must stay inside the package')
try {
  const result = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'),
    '-p', 'tsconfig.json', '--outDir', staging], { stdio: 'inherit' })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
  if (result.status === 0) {
    const previous = await files(output)
    const current = new Set(await files(staging))
    for (const relative of current) {
      const source = join(staging, relative)
      const target = join(output, relative)
      const previousContent = await readFile(target).catch((error) => {
        if (error.code === 'ENOENT') return undefined
        throw error
      })
      if (previousContent?.equals(await readFile(source))) continue
      await mkdir(dirname(target), { recursive: true })
      try {
        await rename(source, target)
      } catch (error) {
        // Windows watchers may allow writes while holding a handle that blocks
        // replacement. Publish the completed file without deleting its path.
        if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(error.code)) throw error
        await copyFile(source, target)
      }
    }
    // tsc does not remove deleted modules; prune only after a successful build.
    for (const relative of previous)
      if (!current.has(relative)) await rm(join(output, relative), { force: true })
  }
} finally {
  await rm(staging, { recursive: true, force: true })
}
