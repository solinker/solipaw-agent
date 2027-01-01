import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

export function createWindowsInstallerBlockmapHook(previous) {
  return async (event) => {
    await previous?.(event)
    if (event.packager.platform.nodeName !== 'win32' || event.target?.name !== 'nsis' ||
        typeof event.file !== 'string' || !/\.exe$/i.test(event.file)) return
    const options = event.target.options
    if (options.useZip !== true || options.differentialPackage !== false)
      throw new Error('Windows installer blockmaps require the configured ZIP payload')

    // This official hook runs after NsisTarget signs the final EXE, before its update metadata is written.
    // ZIP avoids the default 7z-out tree copy; its outer EXE still uses the same updater blockmap format.
    const builderRequire = createRequire(require.resolve('electron-builder'))
    if (builderRequire('app-builder-lib/package.json').version !== '26.15.6')
      throw new Error('Revalidate the Windows blockmap integration before upgrading electron-builder')
    const { createBlockmap } = builderRequire('app-builder-lib/out/targets/differentialUpdateInfoBuilder')
    const updateInfo = await createBlockmap(event.file, event.target, event.packager, event.safeArtifactName)
    event.updateInfo = { ...event.updateInfo, ...updateInfo }
    // Match NsisTarget's elevation metadata, which otherwise has no updateInfo in ZIP mode.
    if (options.perMachine === true && (options.oneClick !== false || options.packElevateHelper))
      event.updateInfo.isAdminRightsRequired = true
  }
}
