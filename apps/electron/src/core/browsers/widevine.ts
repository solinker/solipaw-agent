// Local component discovery based on Moltskin 751e5d90 (MIT, see packages/engine/catalog/Moltskin-LICENSE).
// No browser profiles, downloads or CDM distribution. Only the host architecture is cached.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

export type WidevineSetting = { mode: 'auto' | 'custom' | 'off'; directory?: string }
type Candidate = { source: string; directory: string }
const run = promisify(execFile)
const { platform, arch } = process
const mac = platform === 'darwin'
const win = platform === 'win32'
const library = mac ? 'libwidevinecdm.dylib' : win ? 'widevinecdm.dll' : 'libwidevinecdm.so'
const subdir = path.join('_platform_specific', (mac ? 'mac' : win ? 'win' : 'linux') + '_' + arch)
const versionPattern = /^\d+(?:\.\d+){3}$/
const newest = (a: string, b: string) => b.localeCompare(a, 'en', { numeric: true })

async function* installations(): AsyncGenerator<Candidate> {
  if (mac) {
    for (const source of ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium']) {
      for (const root of ['/Applications', path.join(homedir(), 'Applications')]) {
        yield { source, directory: path.join(root, source + '.app', 'Contents/Frameworks',
          source + ' Framework.framework', 'Versions/Current/Libraries/WidevineCdm') }
      }
    }
  } else if (win) {
    for (const [source, vendor] of [
      ['Google Chrome', 'Google/Chrome'], ['Microsoft Edge', 'Microsoft/Edge'], ['Brave Browser', 'BraveSoftware/Brave-Browser'],
      ['Chromium', 'Chromium'],
    ] as const) {
      for (const base of new Set([process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA])) {
        if (!base || !path.isAbsolute(base)) continue
        const root = path.join(base, vendor, 'Application')
        const versions = await readdir(root).catch(() => [])
        for (const version of versions.filter((v) => versionPattern.test(v)).sort(newest))
          yield { source, directory: path.join(root, version, 'WidevineCdm') }
      }
    }
  } else if (platform === 'linux') {
    for (const [source, base] of [
      ['Google Chrome', '/opt/google/chrome'], ['Microsoft Edge', '/opt/microsoft/msedge'],
      ['Brave Browser', '/opt/brave.com/brave'], ['Chromium', '/usr/lib/chromium'], ['Chromium', '/usr/lib64/chromium'],
    ] as const) yield { source, directory: path.join(base, 'WidevineCdm') }
  }
}

async function inspect({ source, directory }: Candidate) {
  if (win && directory.startsWith('\\\\')) return
  if (!path.isAbsolute(directory) || !['arm64', 'x64'].includes(arch)) return
  const root = await realpath(directory)
  const manifest = path.join(root, 'manifest.json')
  const file = path.join(root, subdir, library)
  if (await realpath(file) !== file || await realpath(manifest) !== manifest) return
  const meta = await stat(manifest)
  if (!meta.isFile() || meta.size > 1024 * 1024 || !(await stat(file)).isFile()) return
  const bytes = await readFile(manifest)
  const data = JSON.parse(bytes.toString()) as Record<string, unknown>
  const version = data.version
  if (data.name !== 'WidevineCdm' || typeof version !== 'string' || !versionPattern.test(version) ||
      !data['x-cdm-module-versions'] || !data['x-cdm-interface-versions'] || !data['x-cdm-host-versions']) return
  if (mac) {
    await run('/usr/bin/codesign', ['--verify', '--strict',
      '-R=anchor apple generic and identifier "libwidevinecdm" and certificate leaf[subject.OU] = "EQHXZ8M8AV"', file], { timeout: 8000 })
  } else if (win) {
    const shell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
    await run(shell, ['-NoProfile', '-NonInteractive', '-Command',
      "$s=Get-AuthenticodeSignature -LiteralPath $env:SOLI_CDM; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch '(^|, )O=Google LLC(,|$)') {exit 1}"],
    { windowsHide: true, timeout: 10000, env: { ...process.env, SOLI_CDM: file } })
  } else {
    if (platform !== 'linux' || !/^\/(opt|usr\/lib(?:64)?)\//.test(root)) return
    for (const entry of [file, manifest, path.dirname(file), path.join(root, '_platform_specific'), root]) {
      const info = await stat(entry)
      if (info.uid !== 0 || (info.mode & 0o022)) return
    }
  }
  const binary = await readFile(file)
  if (mac ? binary.readUInt32LE(0) !== 0xfeedfacf
    : win ? binary.toString('ascii', 0, 2) !== 'MZ'
      : binary.readUInt32BE(0) !== 0x7f454c46) return
  const machine = mac ? binary.readUInt32LE(4) : win ? binary.readUInt16LE(binary.readUInt32LE(60) + 4) : binary.readUInt16LE(18)
  const expected = mac ? [0x100000c, 0x1000007] : win ? [0xaa64, 0x8664] : [183, 62]
  if (machine !== expected[arch === 'arm64' ? 0 : 1]) return
  const digest = createHash('sha256').update(bytes).update(binary).digest('hex')
  return { source, directory: root, version, digest }
}

export async function resolveWidevine(setting: WidevineSetting, dataDirectory: string, prepare = false) {
  if (setting.mode === 'off') return
  const cache = path.join(dataDirectory, 'WidevineCdm', arch)
  const sources = setting.mode === 'custom'
    ? [{ source: 'custom', directory: setting.directory ?? '' }] : installations()
  for await (const source of sources) {
    const component = await inspect(source).catch(() => undefined)
    if (!component) continue
    // Linux uses the root-owned package in place. A user-writable copy loses that trust boundary.
    if (!prepare || platform === 'linux') return component
    const target = path.join(cache, component.version + '-' + component.digest)
    const cached = await inspect({ ...source, directory: target }).catch(() => undefined)
    if (cached?.digest === component.digest) return cached
    await mkdir(cache, { recursive: true, mode: 0o700 })
    const temporary = await mkdtemp(path.join(cache, '.partial-'))
    try {
      await mkdir(path.join(temporary, subdir), { recursive: true })
      for (const name of ['manifest.json', path.join(subdir, library), path.join(subdir, library + '.sig')]) {
        const from = path.join(component.directory, name)
        if (name.endsWith('.sig') && await realpath(from).catch(() => null) !== from) continue
        await copyFile(from, path.join(temporary, name))
      }
      await rename(temporary, target).catch((error: NodeJS.ErrnoException) => {
        if (!['ENOTEMPTY', 'EEXIST', 'EPERM'].includes(error.code ?? '')) throw error
      })
      const result = await inspect({ ...source, directory: target }).catch(() => undefined)
      if (result?.digest === component.digest) return result
    } finally {
      await rm(temporary, { recursive: true, force: true })
    }
    throw new Error('Widevine 缓存校验失败')
  }
  if (setting.mode === 'auto' && platform !== 'linux') {
    const entries = await readdir(cache).catch(() => [])
    for (const name of entries.filter((name) => /^\d+(\.\d+){3}-[0-9a-f]{64}$/.test(name)).sort(newest)) {
      const result = await inspect({ source: 'cache', directory: path.join(cache, name) }).catch(() => undefined)
      if (result && name === result.version + '-' + result.digest) return result
    }
  }
}
