// Isolated feasibility probe. Only synthetic pixels enter the optional local OCR worker.
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { renderSnapshot } from '../../../packages/browser-use/dist/observation/snapshot.js'

const samples = ['USD 19.90', '库存 42 件', '加入购物车', 'A0B8-I1O0']
const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
assert(executablePath, 'Set SOLIPAW_TEST_CHROME_EXECUTABLE to a stock Chrome executable')

async function recognize(directory, crops) {
  const require = createRequire(resolve(directory, 'probe.cjs'))
  const { createWorker, PSM } = require('tesseract.js')
  const langPath = await mkdtemp(join(tmpdir(), 'solipaw-ocr-'))
  let worker
  try {
    const languages = ['eng', 'chi_sim']
    for (const lang of languages) {
      const file = lang + '.traineddata.gz'
      await copyFile(join(directory, 'node_modules/@tesseract.js-data', lang, '4.0.0_best_int', file), join(langPath, file))
    }
    worker = await createWorker(languages, 1, { langPath, cacheMethod: 'none' })
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
    const normalize = text => text.replace(/\s+/g, '')
    for (const { scale, expected, image } of crops) {
      const { data } = await worker.recognize(image, {}, { text: true, blocks: true })
      console.log({ scale, expected, observed: data.text.trim(), match: normalize(data.text) === normalize(expected),
        words: data.blocks.flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words))).length })
    }
  } finally {
    await worker?.terminate()
    await rm(langPath, { recursive: true, force: true })
  }
}

const browser = await chromium.launch({ headless: true, executablePath, args: ['--use-mock-keychain'] })
const crops = []
try {
  console.log('Chrome', browser.version())
  for (const scale of [1, 2]) {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 }, deviceScaleFactor: scale })
    await page.setContent('<style>article{display:inline-block;width:240px}canvas{display:block}</style>' +
      ['Amber', 'Blue', 'Green'].map(name => '<article><h2>' + name + '</h2><button>Buy</button></article>').join(''))
    await page.evaluate(labels => {
      const { devicePixelRatio } = window
      for (const label of labels) {
        const canvas = document.createElement('canvas')
        canvas.width = 240 * devicePixelRatio
        canvas.height = 50 * devicePixelRatio
        canvas.style.width = '240px'
        const ctx = canvas.getContext('2d')
        ctx.scale(devicePixelRatio, devicePixelRatio)
        ctx.fillStyle = 'white'
        ctx.fillRect(0, 0, 240, 50)
        const small = label === labels.at(-1)
        ctx.fillStyle = small ? '#888' : 'black'
        ctx.font = small ? '11px Arial, sans-serif' : '18px Arial, sans-serif'
        ctx.fillText(label, 12, 32)
        document.body.append(canvas)
      }
    }, samples)
    const tree = await page.ariaSnapshotJSON({ mode: 'ai', boxes: true })
    const flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
    const cards = flatten(tree).filter(n => n.role === 'article')
    const buttons = cards.map(n => n.children.find(c => c.role === 'button'))
    assert.deepEqual(cards.map(n => n.children.find(c => c.role === 'heading').name), ['Amber', 'Blue', 'Green'])
    assert.equal(buttons.length, 3)
    assert.equal(new Set(buttons.map(b => b.box.x)).size, 3)
    const snapshot = renderSnapshot(tree)
    for (const button of buttons) {
      assert.equal(button.name, 'Buy')
      assert(snapshot.refs.has(button.ref))
      assert.equal(await page.getByRef(button.ref).count(), 1)
    }
    console.log('DPR', scale, 'button X in CSS pixels', buttons.map(b => b.box.x))
    for (const [i, expected] of samples.entries()) {
      assert(!snapshot.text.includes(expected))
      const image = await page.locator('canvas').nth(i).screenshot({ scale: 'device' })
      assert.equal(image.readUInt32BE(16), 240 * scale)
      crops.push({ scale, expected, image })
    }
    await page.close()
  }
} finally {
  await browser.close()
}
if (process.argv[2]) await recognize(process.argv[2], crops)
