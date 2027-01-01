/* global process, require, module */
const platform = process.env.SOLIPAW_RELEASE_PLATFORM || process.platform
const arch = process.env.SOLIPAW_RELEASE_ARCH || process.arch
const release = process.env.SOLIPAW_RELEASE_BUILD === '1'
const windowsSigning = process.env.SOLIPAW_WINDOWS_SIGNING || 'signed'
if (!['signed', 'unsigned'].includes(windowsSigning)) throw new Error('SOLIPAW_WINDOWS_SIGNING must be signed or unsigned')
const unsignedWindowsRelease = windowsSigning === 'unsigned'
if (unsignedWindowsRelease && (platform !== 'win32' || !release))
  throw new Error('Unsigned releases must explicitly target Windows')
if (unsignedWindowsRelease && (process.env.CSC_LINK || process.env.WIN_CSC_LINK))
  throw new Error('Unsigned Windows releases must not receive signing credentials')
const { macSigningOptions } = require('./scripts/mac-signing.cjs')
const { updateFeedUrl, supportsUpdateFeed } = require('./scripts/update-feed.cjs')
// 本地 --dir 打包可以针对不发布的平台（例如 Linux arm64），那时不写更新源。
const updateUrl = !release && !supportsUpdateFeed(platform, arch) ? undefined
  : updateFeedUrl(platform, arch, process.env.SOLIPAW_WEB_URL || (release ? undefined : 'https://solipaw.com'))
const { distributionFilters, createDistributionHooks } = require('./scripts/distribution-audit.mjs')
const { createWindowsInstallerBlockmapHook } = require('./scripts/windows-installer-blockmap.mjs')
const bundle = process.env.SOLIPAW_RELEASE_BUNDLE
const mainHash = process.env.SOLIPAW_RELEASE_MAIN_SHA256
if (bundle && !mainHash) throw new Error('Missing desktop release main process digest')
const distributionHooks = createDistributionHooks(mainHash)
const { desktopBrand } = require('./src/shared/brand.ts')
const { name: productName, shortName } = desktopBrand(process.env.SOLIPAW_DESKTOP_EDITION)
// 保留 Electron 读取的 package.json 名称（safeStorage、日志目录）及 Windows 可执行文件名。
const { productName: internalName } = require('./package.json')

module.exports = {
  ...distributionHooks,
  artifactBuildCompleted: createWindowsInstallerBlockmapHook(distributionHooks.artifactBuildCompleted),
  forceCodeSigning: release && !unsignedWindowsRelease,
  appId: 'com.solipaw.solipaw',
  // deb 用 productName 决定 /opt 下的目录；Linux 启动器单独指定显示名。
  productName: platform === 'linux' ? internalName : productName,
  // 下载清单只允许 ASCII 文件名。
  artifactName: 'Solipaw-${version}-${arch}.${ext}',
  extraMetadata: { description: productName },
  protocols: [{ name: `${productName} Google sign-in`, schemes: ['solipaw'] }],
  // 本地一次构建多个平台时，每个平台各用一个输出目录（发布审计要求一个目录只有一次构建）。
  directories: { output: process.env.SOLIPAW_RELEASE_OUTPUT || 'release', buildResources: 'resources/icons' },
  // 原生 SQLite 依赖随目标架构分发。
  files: [
    bundle ? { from: bundle, to: 'out', filter: distributionFilters } : 'out/**/*',
    'package.json',
    // source-map's optional browser debug bundle embeds a full source map.
    '!node_modules/source-map/dist/source-map.debug.js',
    '!node_modules/@solipaw/*/.dist-build-*/**',
    '!node_modules/@solipaw/browser-use/evals/**',
    // Keep the native Node worker and all CPU variants. Only the browser bundles and unused language sets are excluded.
    '!node_modules/@tesseract.js-data/*/4.0.0/**',
    '!node_modules/tesseract.js/dist/**',
    '!node_modules/zlibjs/bin/*.dev.*',
    '!node_modules/tesseract.js-core/*.wasm.js',
    '!node_modules/better-sqlite3/{deps,src,binding.gyp}{,/**}',
    `!node_modules/better-sqlite3/prebuilds/!(${platform}-${arch}).node`,
    ...distributionFilters.slice(1),
  ],
  // 13.x 自带 Node-API 预编译，不需要针对 Electron 重新编译。
  npmRebuild: false,
  extraResources: [
    { from: 'resources/icons', to: 'icons', filter: distributionFilters },
  ],
  asarUnpack: ['**/node_modules/better-sqlite3/**/*.node'],
  electronFuses: {
    runAsNode: false,
    enableCookieEncryption: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  },
  // GitHub Releases 下载对差分更新使用单个 Range 请求。
  publish: updateUrl ? [{ provider: 'generic', url: updateUrl, useMultipleRangeRequest: false }] : null,
  mac: {
    entitlements: 'resources/entitlements.mac.plist',
    entitlementsInherit: 'resources/entitlements.mac.plist',
    // Icon Composer 图标：macOS 26 起不再被系统套底板加玻璃；旧系统用 actool 从中生成的 icns。需要 Xcode 26。
    icon: 'resources/app.icon',
    category: 'public.app-category.productivity',
    // 系统询问麦克风、摄像头时显示的用途。
    extendInfo: {
      NSMicrophoneUsageDescription: `${shortName} 打开的浏览器需要使用麦克风，网页仍会单独询问。`,
      NSCameraUsageDescription: `${shortName} 打开的浏览器需要使用摄像头，网页仍会单独询问。`,
    },
    target: ['dmg', 'zip'],
    ...macSigningOptions(process.env, platform === 'darwin' && release),
  },
  win: {
    executableName: internalName,
    icon: 'resources/icons/app.ico',
    target: ['nsis'],
    signExecutable: !unsignedWindowsRelease,
    verifyUpdateCodeSignature: !unsignedWindowsRelease,
  },
  // AppImage 自带 blockmap，electron-updater 可直接增量更新；deb 整包更新，由 electron-updater 调 pkexec/sudo 执行 dpkg。
  // 两者都不签名。deb 装到 /opt/solipaw，安装脚本会在 Ubuntu 24.04 等系统上放入 AppArmor 配置，Chromium 沙箱才能启动；
  // 同时放入内置浏览器内核的配置（下载到 ~/.config/solipaw/browser-kernels，没有它内核建不起沙箱）。AppImage 没有安装步骤。
  linux: {
    extraResources: [{ from: 'build/linux/apparmor-browser-kernel', to: 'apparmor-browser-kernel' }],
    icon: 'resources/icons/linux',
    target: ['AppImage', 'deb'],
    maintainer: 'Solipaw',
    desktop: { entry: { Name: productName } },
    // 包名带 @ 和 /，不能当可执行文件名；desktopName 让窗口与 solipaw.desktop 关联。
    executableName: 'solipaw',
    syncDesktopName: true,
    category: 'Utility',
  },
  // electron-builder 在 macOS 上自带的 gtar 工具包里没有 xz，默认的 xz 压缩会失败；gzip 用系统自带的。
  deb: { compression: 'gz', afterInstall: 'build/linux/after-install.tpl', afterRemove: 'build/linux/after-remove.tpl' },
  nsis: {
    shortcutName: productName,
    useZip: true,
    differentialPackage: false,
    installerIcon: 'resources/icons/app.ico',
    uninstallerIcon: 'resources/icons/app.ico',
    installerHeaderIcon: 'resources/icons/app.ico',
  },
}
