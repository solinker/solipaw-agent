import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import semver from 'semver'
import YAML from 'yaml'
import { desktopReleaseTargets, desktopReleaseManifestSchema, desktopReleaseHasSeparateBlockmap } from '@solipaw/contracts/desktop-release'
import { distributionAuditName, validateDistributionAudit } from './distribution-audit.mjs'

export const releaseTargets = desktopReleaseTargets.map((target) => ({
  ...target, required: { darwin: ['.zip', '.dmg'], win32: ['.exe'], linux: ['.AppImage', '.deb'] }[target.platform], optional: [],
}))

function selectedReleaseTargets(targetIds = releaseTargets.map(({ id }) => id)) {
  if (!Array.isArray(targetIds) || !targetIds.length || new Set(targetIds).size !== targetIds.length ||
      targetIds.some((id) => !releaseTargets.some((target) => target.id === id)))
    throw new Error('Release targets must be a non-empty list of unique supported target IDs')
  return releaseTargets.filter(({ id }) => targetIds.includes(id))
}

// 本地发布把不签名的 Windows 与其他平台放进同一份清单。
function validateWindowsSigning(windowsSigning) {
  if (!['signed', 'unsigned'].includes(windowsSigning))
    throw new Error('SOLIPAW_WINDOWS_SIGNING must be signed or unsigned')
}

function targetSigning(target, windowsSigning, macSigning) {
  return { darwin: macSigning, win32: windowsSigning, linux: 'unsigned' }[target.platform]
}

function validateMacSigning(macSigning) {
  if (!['signed', 'adhoc'].includes(macSigning)) throw new Error('SOLIPAW_MAC_SIGNING must be signed or adhoc')
}

async function hashes(file) {
  const sha256 = createHash('sha256'), sha512 = createHash('sha512')
  for await (const chunk of createReadStream(file)) { sha256.update(chunk); sha512.update(chunk) }
  return { sha256: sha256.digest('hex'), sha512: sha512.digest('base64') }
}

function versionedFile(name, version, extensions) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(name)) return false
  const escaped = version.replaceAll('.', '\\.')
  return new RegExp(`(?:^|[-_ ])${escaped}(?=$|[-_ ]|\\.(?![0-9]))`).test(name) &&
    extensions.some((extension) => name.endsWith(extension))
}

/** Check only local bytes. This is integrity validation, NOT a signature or
 * notarization attestation; those checks run on the actual build platform. */
export async function validateReleaseArtifacts(root, version, requireAll = false, targetIds, windowsSigning = 'signed', macSigning = 'signed') {
  validateWindowsSigning(windowsSigning)
  validateMacSigning(macSigning)
  if (semver.valid(version) !== version || !/^\d+\.\d+\.\d+$/.test(version))
    throw new Error('Stable releases require an exact, non-prerelease desktop version')
  const releases = []
  for (const target of selectedReleaseTargets(targetIds)) {
    const folder = path.join(root, `desktop-${target.id}`)
    let folderStat
    try { folderStat = await lstat(folder) } catch (error) {
      if (!requireAll && error.code === 'ENOENT') continue
      throw new Error(`${target.id}: missing release directory`, { cause: error })
    }
    if (!folderStat.isDirectory() || folderStat.isSymbolicLink())
      throw new Error(`${target.id}: release directory must not be a symbolic link`)
    const entries = await readdir(folder, { withFileTypes: true })
    if (entries.length > 32 || entries.some((entry) => !entry.isFile()))
      throw new Error(`${target.id}: expected a bounded, flat directory of regular files`)
    const names = entries.map((entry) => entry.name)
    if (!names.includes(target.manifest)) throw new Error(`${target.id}: missing update metadata`)
    const metadataPath = path.join(folder, target.manifest)
    if ((await lstat(metadataPath)).size > 64 * 1024) throw new Error(`${target.id}: metadata exceeds budget`)
    // Keep these validated bytes for upload; never re-read different metadata later.
    const metadata = await readFile(metadataPath)
    const manifest = YAML.parse(metadata.toString('utf8'), { maxAliasCount: 0, uniqueKeys: true })
    if (!manifest || manifest.version !== version || !Array.isArray(manifest.files) ||
        !manifest.files.length || manifest.files.length > 16)
      throw new Error(`${target.id}: invalid update metadata`)
    // The current build uses full NSIS installers, not nsis-web packages. Do
    // not allow additional downloader URLs outside the verified files array.
    const metadataKeys = new Set(['version', 'files', 'path', 'sha512', 'releaseDate',
      'releaseName', 'releaseNotes', 'stagingPercentage', 'minimumSystemVersion'])
    if (Object.keys(manifest).some((key) => !metadataKeys.has(key)))
      throw new Error(`${target.id}: unsupported update metadata field`)
    const listed = new Set()
    for (const item of manifest.files) {
      if (!item || Object.keys(item).some((key) => !['url', 'sha512', 'size', 'blockMapSize', 'isAdminRightsRequired'].includes(key)) ||
          !versionedFile(item.url, version, [...target.required, ...target.optional]) || listed.has(item.url) ||
          !Number.isSafeInteger(item.size) || item.size <= 0 || typeof item.sha512 !== 'string')
        throw new Error(`${target.id}: invalid or duplicate update file`)
      if ((item.blockMapSize !== undefined && (!Number.isSafeInteger(item.blockMapSize) || item.blockMapSize <= 0 || item.blockMapSize >= item.size)) ||
          (item.isAdminRightsRequired !== undefined && typeof item.isAdminRightsRequired !== 'boolean'))
        throw new Error(`${target.id}: invalid updater file options`)
      listed.add(item.url)
    }
    for (const extension of target.required) {
      if (![...listed].some((name) => name.endsWith(extension)))
        throw new Error(`${target.id}: metadata is missing its ${extension} installer`)
    }
    // The pinned electron-builder emits both the file list and primary path/hash.
    // Validate their agreement before publishing the current updater manifest.
    const primary = manifest.files.find((item) => item.url === manifest.path)
    if (!primary || manifest.sha512 !== primary.sha512)
      throw new Error(`${target.id}: top-level update path/hash does not match the primary file`)
    const approved = new Set([target.manifest, distributionAuditName, ...listed])
    for (const name of listed) {
      if (desktopReleaseHasSeparateBlockmap(name)) approved.add(`${name}.blockmap`)
    }
    if (names.some((name) => !approved.has(name)) || [...approved].some((name) => !names.includes(name)))
      throw new Error(`${target.id}: unexpected or missing artifact; only the verified release set is allowed`)
    const files = []
    for (const name of names.filter((name) => name !== target.manifest && name !== distributionAuditName).sort()) {
      const file = path.join(folder, name)
      const details = await lstat(file)
      if (!details.isFile() || details.size <= 0) throw new Error(`${target.id}: invalid artifact`)
      const digest = await hashes(file)
      const item = manifest.files.find((item) => item.url === name)
      if (item && (item.sha512 !== digest.sha512 || item.size !== details.size))
        throw new Error(`${target.id}: metadata does not match installer bytes`)
      files.push({ name, file, size: details.size, ...digest })
    }
    await validateDistributionAudit(folder, target.id, version, files)
    releases.push({ target, folder, metadata, files })
  }
  if (!releases.length) throw new Error('No release artifacts found')
  if (requireAll) releaseCatalog(releases, version, targetIds, windowsSigning, macSigning)
  return releases
}

/** Build the activation record exclusively from checked metadata and artifact bytes. */
export function releaseCatalog(releases, version, targetIds, windowsSigning = 'signed', macSigning = 'signed') {
  validateWindowsSigning(windowsSigning)
  validateMacSigning(macSigning)
  const selected = selectedReleaseTargets(targetIds)
  if (releases.length !== selected.length || selected.some(({ id }) => !releases.some(({ target }) => target.id === id)))
    throw new Error('Release artifacts must exactly match the selected targets')
  return desktopReleaseManifestSchema.parse({
    schemaVersion: 2, version,
    targets: releases.map((release) => {
      const { version: _version, ...update } = YAML.parse(release.metadata.toString('utf8'), { maxAliasCount: 0, uniqueKeys: true })
      return {
        id: release.target.id, signing: targetSigning(release.target, windowsSigning, macSigning), update,
        files: release.files.map(({ name, size, sha256, sha512 }) => ({
          name, size, sha256, sha512,
        })),
      }
    }),
  })
}
