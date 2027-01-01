/* global navigator, fetch, AbortSignal */
const stack = document.querySelector('.stack')
const switches = [...document.querySelectorAll('.switches button')]
const profiles = [
  ['macOS', 'Asia/Tokyo', '日本語'],
  ['Windows', 'Europe/London', 'English'],
  ['Linux', 'Asia/Shanghai', '简体中文'],
]

function selectProfile(index) {
  stack.dataset.profile = index
  switches.forEach((button, i) => button.setAttribute('aria-pressed', i === index))
  document.querySelector('#profile-name').textContent = switches[index].textContent
  stack.querySelectorAll('dd').forEach((value, i) => {
    value.textContent = profiles[index][i]
  })
}
switches.forEach((button, i) => button.addEventListener('click', () => selectProfile(i)))
document.querySelector('.switches').hidden = false

const language = document.querySelector('#language')
const labels = [...document.querySelectorAll('[data-en]')]
for (const label of labels) label.dataset.zh = label.textContent
function setLanguage(english) {
  document.documentElement.lang = english ? 'en' : 'zh-CN'
  document.title = english ? 'SoliPaw · Fingerprint Browser' : '巧狸指纹浏览器 · SoliPaw'
  language.textContent = english ? '中文' : 'English'
  language.lang = english ? 'zh-CN' : 'en'
  stack.setAttribute('aria-label', english ? stack.dataset.label : '配置示例')
  for (const label of labels) label.textContent = english ? label.dataset.en : label.dataset.zh
  selectProfile(Number(stack.dataset.profile))
}
language.hidden = false
language.addEventListener('click', () => setLanguage(document.documentElement.lang !== 'en'))
setLanguage(!navigator.language.toLowerCase().startsWith('zh'))

// Keep the plain Releases links usable before the first release, offline, and under API rate limits.
async function showInstallers() {
  const menu = document.querySelector('#assets')
  if (!('showPopover' in menu)) return
  const response = await fetch('https://api.github.com/repos/solinker/solipaw/releases/latest', {
    signal: AbortSignal.timeout(5000),
    credentials: 'omit',
  })
  if (!response.ok) return
  const { tag_name: tag, assets, draft, prerelease } = await response.json()
  const version = /^desktop-v(\d+\.\d+\.\d+)$/.exec(tag)?.[1]
  if (!version || draft || prerelease || !Array.isArray(assets)) return
  const names = new Set(
    assets.filter((asset) => asset.state === 'uploaded').map((asset) => asset.name)
  )
  const title = document.createElement('strong')
  title.textContent = 'SoliPaw ' + version
  menu.append(title)
  for (const [suffix, label] of [
    ['arm64.dmg', 'macOS · Apple Silicon'],
    ['x64.dmg', 'macOS · Intel'],
    ['x64.exe', 'Windows · x64'],
    ['amd64.deb', 'Linux · Debian / Ubuntu'],
    ['x86_64.AppImage', 'Linux · AppImage'],
  ]) {
    const name = `Solipaw-${version}-${suffix}`
    if (!names.has(name)) continue
    const link = document.createElement('a')
    link.href = `https://github.com/solinker/solipaw/releases/download/${tag}/${name}`
    link.textContent = label
    link.append(document.querySelector('.primary svg').cloneNode(true))
    menu.append(link)
  }
  if (menu.querySelector('a')) document.querySelector('#installers').hidden = false
}
showInstallers().catch(() => {})
