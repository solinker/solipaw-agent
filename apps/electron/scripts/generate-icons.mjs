import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { solipawMark } from '@solipaw/ui/lib/solipaw-mark'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const icons = path.join(root, 'resources/icons')
const branding = path.join(root, 'resources/branding/solipaw')
const rendererIcons = path.resolve(root, 'src/renderer/public/brand/solipaw')
for (const dir of [path.join(icons, 'linux'), rendererIcons])
  await mkdir(dir, { recursive: true })

const mark = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="${solipawMark.viewBox}">
  <title>SoliPaw · 双环 S</title>
  <style>
    @media (prefers-color-scheme: dark) {
      g { fill: #faf5eb; }
      .tip { fill: #ff824c; }
    }
  </style>
  <g fill="#302420">
    <path d="${solipawMark.body}"/>
    <path d="${solipawMark.band}"/>
  </g>
  <path class="tip" fill="#d96b42" d="${solipawMark.tip}"/>
</svg>
`)
await writeFile(path.join(branding, 'mark.svg'), mark)
const compactMark = await readFile(path.join(branding, 'mark-compact.svg'))
const wordmark = await readFile(path.join(branding, 'wordmark.svg'))
const canvas = 1024
const background = '#faf9f5'

async function markLayer(tileSize, source = mark, ratio = 0.733) {
  const size = 2 * Math.round(tileSize * ratio / 2)
  const left = (canvas - size) / 2
  return { input: await sharp(source).resize(size).png().toBuffer(), left, top: left }
}

async function appArtwork(tileSize, source, ratio) {
  const inset = (canvas - tileSize) / 2
  const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}"><rect x="${inset}" y="${inset}" width="${tileSize}" height="${tileSize}" rx="${tileSize * 2 / 9}" fill="${background}"/></svg>`)
  return sharp(tile).composite([await markLayer(tileSize, source, ratio)]).png().toBuffer()
}

// 小图使用加宽环纹间隙的专用稿，减少底板留白。
const artwork = await appArtwork(864)
const compact = await appArtwork(960, compactMark, 0.86)
const app = (size) => sharp(size <= 24 ? compact : artwork).resize(size, size).png().toBuffer()

async function busy(source, size, template = false) {
  // 单色菜单栏没有底板，状态点靠右下角，留出 1.5 个逻辑像素的透明间隔。
  const center = template ? 28 : 26
  const circle = (radius, color) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32"><circle cx="${center}" cy="${center}" r="${radius}" fill="${color}"/></svg>`)
  return sharp(source).resize(size, size).composite([
    template ? { input: circle(7, '#000000'), blend: 'dest-out' } : { input: circle(6, background) },
    { input: circle(4, template ? '#000000' : '#26834a') },
  ]).png().toBuffer()
}

async function ico(render, sizes) {
  const images = await Promise.all(sizes.map(render))
  const header = Buffer.alloc(6 + sizes.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  sizes.forEach((size, index) => {
    const entry = 6 + index * 16
    header[entry] = size === 256 ? 0 : size
    header[entry + 1] = size === 256 ? 0 : size
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(images[index].length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += images[index].length
  })
  return Buffer.concat([header, ...images])
}
async function icns(render) {
  // PNG-backed ICNS representations, including Retina slots; works on every build host.
  const representations = [
    ['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256],
    ['ic09', 512], ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512],
  ]
  const chunks = await Promise.all(representations.map(async ([type, size]) => {
    const image = await render(size)
    const header = Buffer.alloc(8)
    header.write(type)
    header.writeUInt32BE(image.length + 8, 4)
    return Buffer.concat([header, image])
  }))
  const header = Buffer.alloc(8)
  header.write('icns')
  header.writeUInt32BE(8 + chunks.reduce((total, chunk) => total + chunk.length, 0), 4)
  return Buffer.concat([header, ...chunks])
}

const appSizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
const traySizes = [16, 20, 24, 32, 40, 48, 64]
const running = async (size) => busy(await app(size), size)
const appIco = await ico(app, appSizes)
const appIcns = await icns(app)
const trayIco = await ico(app, traySizes)
const busyIco = await ico(running, traySizes)
const logo = await app(128)
const favicon = await ico(app, [16, 32, 48])
for (const suffix of ['', '-white']) {
  await writeFile(path.join(rendererIcons, `logo${suffix}.png`), logo)
  await writeFile(path.join(icons, `app${suffix}.png`), artwork)
  await writeFile(path.join(icons, `app${suffix}.ico`), appIco)
  await writeFile(path.join(icons, `app${suffix}.icns`), appIcns)
  await writeFile(path.join(icons, `tray${suffix}.ico`), trayIco)
  await writeFile(path.join(icons, `tray-busy${suffix}.ico`), busyIco)
  for (const [scale, size] of [['', 32], ['@2x', 64]]) {
    await writeFile(path.join(icons, `tray${suffix}${scale}.png`), await app(size))
    await writeFile(path.join(icons, `tray-busy${suffix}${scale}.png`), await running(size))
  }
}
for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024])
  await writeFile(path.join(icons, 'linux', `${size}x${size}.png`), await app(size))

await writeFile(path.join(rendererIcons, 'mark.svg'), mark)
await writeFile(path.join(rendererIcons, 'mark-compact.svg'), compactMark)
await writeFile(path.join(rendererIcons, 'wordmark.svg'), wordmark)
await writeFile(path.join(rendererIcons, 'favicon.ico'), favicon)

// macOS 的两种屏幕倍率都使用同一个透明轮廓，系统按菜单栏明暗着色。
const silhouette = await sharp(compactMark).resize(256).png().toBuffer()
for (const [scale, size] of [['', 16], ['@2x', 32]]) {
  const template = await sharp(silhouette).resize(size, size).linear([0, 0, 0, 1], [0, 0, 0, 0]).png().toBuffer()
  await writeFile(path.join(icons, `trayTemplate${scale}.png`), template)
  await writeFile(path.join(icons, `trayBusyTemplate${scale}.png`), await busy(template, size, true))
}

// Apple 平台由系统裁切圆角。Icon Composer 自带底色，触屏图标需要铺满背景。
const layer = await sharp({ create: { width: canvas, height: canvas, channels: 4, background: '#00000000' } })
  .composite([await markLayer(canvas)]).png().toBuffer()
await writeFile(path.join(rendererIcons, 'apple-touch-icon.png'), await sharp(layer)
  .flatten({ background }).resize(180, 180).png().toBuffer())
const assets = path.join(root, 'resources/app.icon/Assets')
await mkdir(assets, { recursive: true })
await writeFile(path.join(assets, 'mark.png'), layer)
// The public Electron project must be able to regenerate its icons without a Cloud checkout.
if (process.argv.includes('--cloud')) {
  await writeFile(path.resolve(root, '../site/mark.svg'), mark)
  const admin = path.resolve(root, '../cloud/admin/public')
  await cp(rendererIcons, path.resolve(root, '../cloud/public/brand/solipaw'), { recursive: true })
  await writeFile(path.join(admin, 'solipaw.png'), logo)
  await writeFile(path.join(admin, 'favicon.ico'), favicon)
  const adminBrand = path.join(admin, 'brand/solipaw')
  await mkdir(adminBrand, { recursive: true })
  await writeFile(path.join(adminBrand, 'mark.svg'), mark)
}
console.log('Generated SoliPaw ringtail icons.')
