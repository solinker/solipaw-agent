/* global module */
// Keep credential precedence aligned with electron-builder 26's MacTargetHelper.
function macSigningOptions(env, release = false) {
  if (env.SOLIPAW_MAC_SIGNING === 'adhoc') {
    if (release) throw new Error('Free ad-hoc signing cannot be used for an official macOS release')
    return { identity: '-', hardenedRuntime: false, notarize: false }
  }
  const appleId = ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']
  const apiKey = ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER']
  const credentials = appleId.slice(0, 2).some((name) => env[name]) ? appleId
    : apiKey.some((name) => env[name]) ? apiKey
      : env.APPLE_KEYCHAIN_PROFILE ? ['APPLE_KEYCHAIN_PROFILE'] : []
  const signing = Boolean(release || env.CSC_LINK || (env.CSC_NAME && env.CSC_NAME !== '-'))

  if (release) {
    if (env.CSC_NAME === '-' || (!env.CSC_LINK && env.CSC_IDENTITY_AUTO_DISCOVERY === 'false'))
      throw new Error('macOS release requires Developer ID signing; remove settings that disable identity discovery or select ad-hoc signing')
    if (!/^[A-Z0-9]{10}$/.test(env.APPLE_TEAM_ID ?? ''))
      throw new Error('macOS release requires the approved 10-character APPLE_TEAM_ID')
    if (!credentials.length)
      throw new Error('macOS release requires notarization credentials: APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD, an Apple API key, or APPLE_KEYCHAIN_PROFILE')
    const missing = credentials.filter((name) => !env[name])
    if (missing.length) throw new Error(`Missing macOS notarization configuration: ${missing.join(', ')}`)
  }

  return {
    // undefined allows electron-builder to import CSC_LINK or discover CSC_NAME
    // in the local keychain. Never override those with an ad-hoc identity.
    identity: signing ? undefined : '-',
    hardenedRuntime: signing,
    notarize: Boolean(credentials.length),
  }
}

function freeMacBuildEnvironment(env) {
  if (env.SOLIPAW_RELEASE_BUILD === '1')
    throw new Error('make:mac creates a free ad-hoc build; use the official release workflow for SOLIPAW_RELEASE_BUILD=1')
  // electron-builder imports CSC_LINK before selecting the signing identity.
  // Isolate credentials in the child process so free builds never import them.
  return {
    ...Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('CSC_') && !name.startsWith('APPLE_'))),
    SOLIPAW_MAC_SIGNING: 'adhoc',
    CSC_IDENTITY_AUTO_DISCOVERY: 'false',
  }
}

module.exports = { macSigningOptions, freeMacBuildEnvironment }
