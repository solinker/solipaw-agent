/** 发行地区在构建时确定，切换界面语言不会改变安装名称。 */
export function desktopBrand(edition = 'cn') {
  const englishName = 'Solipaw'
  if (edition === 'cn') {
    const name = '巧狸浏览器'
    return { name, shortName: '巧狸', aboutName: `${name} ${englishName}` }
  }
  if (edition === 'global') return { name: englishName, shortName: englishName, aboutName: englishName }
  throw new Error('SOLIPAW_DESKTOP_EDITION must be cn or global')
}

declare const __SOLIPAW_BRAND__: ReturnType<typeof desktopBrand>
const brand = typeof __SOLIPAW_BRAND__ === 'undefined' ? desktopBrand() : __SOLIPAW_BRAND__
export const BRAND_NAME = brand.name
export const SHORT_NAME = brand.shortName
export const ABOUT_NAME = brand.aboutName

/**
 * 安装版的用户数据目录名（Electron 的 userData：macOS ~/Library/Application Support/solipaw，
 * Windows %APPDATA%\solipaw，Linux ~/.config/solipaw）。Electron 默认用 productName 当目录名，这里固定下来，
 * 改显示名时数据不会搬家；0.4.0 的数据就在这个目录。Linux 的 AppArmor 配置（build/linux/apparmor-browser-kernel）按它写。
 */
export const DATA_DIRECTORY = 'solipaw'
