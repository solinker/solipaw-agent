import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = path.dirname(fileURLToPath(import.meta.url))
const appSizes = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256]
const traySizes = [16, 20, 24, 32, 40, 48, 64]
const manifest = { format: '32-bit RGBA / sRGB', generated: [] }

async function png(source, size, relativePath) {
  const image = await sharp(path.join(root, source)).resize(size, size).ensureAlpha().toColourspace('srgb').png().toBuffer()
  const metadata = await sharp(image).metadata()
  assert.equal(metadata.width, size)
  assert.equal(metadata.height, size)
  assert.equal(metadata.hasAlpha, true)
  const alpha = await sharp(image).extractChannel('alpha').raw().toBuffer()
  assert.equal(alpha[0], 0, `${relativePath}: top-left corner must be transparent`)
  assert.equal(alpha[size - 1], 0)
  assert.equal(alpha[alpha.length - 1], 0)
  assert.ok(alpha.includes(255), `${relativePath}: missing opaque artwork`)
  await mkdir(path.dirname(path.join(root, relativePath)), { recursive: true })
  await writeFile(path.join(root, relativePath), image)
  manifest.generated.push({ file: relativePath, size, source, transparentPixels: alpha.filter((value) => value === 0).length })
  return image
}

async function ico(name, sizes, sourceForSize) {
  const images = []
  for (const size of sizes) images.push(await png(sourceForSize(size), size, `png/${name}/${size}.png`))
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
  const output = Buffer.concat([header, ...images])
  await writeFile(path.join(root, `${name}.ico`), output)
  const saved = await readFile(path.join(root, `${name}.ico`))
  assert.equal(saved.readUInt16LE(2), 1)
  assert.equal(saved.readUInt16LE(4), sizes.length)
  for (let index = 0; index < sizes.length; index++) {
    const entry = 6 + index * 16
    const start = saved.readUInt32LE(entry + 12)
    const length = saved.readUInt32LE(entry + 8)
    const embedded = await sharp(saved.subarray(start, start + length)).metadata()
    assert.equal(embedded.width, sizes[index])
    assert.equal(embedded.height, sizes[index])
    assert.equal(embedded.hasAlpha, true)
    assert.equal(saved.readUInt16LE(entry + 6), 32)
  }
  manifest.generated.push({ file: `${name}.ico`, sizes, bytes: saved.length, validatedEmbeddedPNGs: images.length })
}

await ico('tray', traySizes, (size) => `source/tray-${size <= 24 ? 'small' : 'detail'}.png`)
await png('source/tray-detail.png', 1024, 'tray-master.png')
await png('source/tray-small.png', 1024, 'tray-small-master.png')
if (!process.argv.includes('--tray-only')) {
  await ico('app', appSizes, () => 'source/app-master.png')
  await png('source/app-master.png', 1024, 'app-master.png')
  await png('source/app-master.png', 512, 'png/app/512.png')
}
await writeFile(path.join(root, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
console.log(JSON.stringify({ files: manifest.generated.length, icoContainersValidated: process.argv.includes('--tray-only') ? 1 : 2 }))
