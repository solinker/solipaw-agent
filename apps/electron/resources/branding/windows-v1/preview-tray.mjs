import sharp from 'sharp'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const layers = []
const sizes = [16, 20, 24, 32, 40, 48, 64]
let text = ''
for (const [column, fill] of [[0, '#182539'], [1, '#edf3fc']]) {
  let x = 78 + column * 570
  for (const size of sizes) {
    layers.push({ input: path.join(root, `png/tray/${size}.png`), left: x + Math.floor((64 - size) / 2), top: 516 + Math.floor((64 - size) / 2) })
    text += `<text x="${x + 32}" y="612" fill="${fill}" text-anchor="middle" font-size="14">${size}px</text>`
    x += 70
  }
  layers.push({ input: await sharp(path.join(root, 'tray-master.png')).resize(232, 232).png().toBuffer(), left: 76 + column * 570, top: 208 })
  layers.push({ input: await sharp(path.join(root, 'tray-small-master.png')).resize(232, 232).png().toBuffer(), left: 316 + column * 570, top: 208 })
}
const base = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="700">
<rect width="1200" height="700" fill="#e9eef6"/>
<g font-family="Microsoft YaHei, sans-serif">
<text x="40" y="64" fill="#14243c" font-size="32" font-weight="700">solipaw · Windows 托盘图标</text>
<text x="42" y="102" fill="#53637c" font-size="16">上方：细节母版 / 小尺寸母版&#x3000;下方：各尺寸按实际像素展示</text>
<rect x="40" y="140" width="550" height="510" rx="24" fill="#fff"/>
<rect x="610" y="140" width="550" height="510" rx="24" fill="#20252f"/>
<text x="68" y="184" fill="#17283f" font-size="20" font-weight="600">浅色背景</text>
<text x="638" y="184" fill="#edf3fc" font-size="20" font-weight="600">深色背景</text>
<path d="M68 478H562M638 478H1132" stroke="#8191a5" stroke-opacity=".3"/>
${text}</g></svg>`)
await sharp(base).composite(layers).png().toFile(path.join(root, 'preview-tray.png'))
console.log('preview-tray.png')
