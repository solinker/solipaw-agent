/* global process, URL, module */
function supportsUpdateFeed(platform, arch) {
  return (platform === 'darwin' && ['arm64', 'x64'].includes(arch)) || (['win32', 'linux'].includes(platform) && arch === 'x64')
}

function updateFeedUrl(platform, arch, value = process.env.SOLIPAW_WEB_URL) {
  if (!value) throw new Error('SOLIPAW_WEB_URL is required for desktop release builds')
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new Error('SOLIPAW_WEB_URL must be a production HTTPS URL without credentials, query or fragment')
  if (!supportsUpdateFeed(platform, arch))
    throw new Error('Desktop releases support macOS arm64, macOS x64, Windows x64 and Linux x64')
  return `${url.origin}/api/desktop/updates/${platform}/${arch}`
}

module.exports = { updateFeedUrl, supportsUpdateFeed }
