import { createRequire } from 'node:module'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Worker } from 'tesseract.js'

const require = createRequire(import.meta.url)
async function start() {
  const { createWorker } = (await import('tesseract.js')).default
  // Tesseract 7 initializes mixed languages by file name. Only bundled language
  // files enter this private temporary directory. The image stays in memory.
  const langPath = await mkdtemp(join(tmpdir(), 'solipaw-ocr-'))
  try {
    const languages = ['eng', 'chi_sim']
    for (const code of languages) {
      const file = code + '.traineddata.gz'
      const source = require.resolve('@tesseract.js-data/' + code + '/4.0.0_best_int/' + file)
      await copyFile(source, join(langPath, file))
    }
    return await createWorker(languages, 1, { langPath, cacheMethod: 'none', errorHandler: () => {} })
  } finally {
    await rm(langPath, { recursive: true, force: true })
  }
}

/** Serial page tools share a worker within a turn. No image, file or user-provided URL survives it. */
export class LocalOCR {
  private worker?: Promise<Worker>
  private idle?: NodeJS.Timeout

  async recognize(png: Buffer, signal?: AbortSignal) {
    const lifetime = AbortSignal.any([AbortSignal.timeout(25_000), ...(signal ? [signal] : [])])
    lifetime.throwIfAborted()
    clearTimeout(this.idle)
    const pending = this.worker ??= start()
    const read = async () => {
      const worker = await pending
      lifetime.throwIfAborted()
      const { data } = await worker.recognize(png)
      lifetime.throwIfAborted()
      const text = data.text.replace(/[\p{Cf}\p{Cc}]/gu, ' ').trim()
      return { text: text.slice(0, 4000), truncated: text.length > 4000, confidence: Math.round(data.confidence) }
    }
    let abort!: () => void
    const stopped = new Promise<never>((_, reject) => {
      abort = () => reject(lifetime.reason)
      lifetime.addEventListener('abort', abort, { once: true })
    })
    try {
      return await Promise.race([read(), stopped])
    } catch {
      void this.close()
      throw new Error('本机图片识别未完成。请检查页面或手动核对。')
    } finally {
      lifetime.removeEventListener('abort', abort)
      if (this.worker === pending) {
        this.idle = setTimeout(() => void this.close(), 30_000)
        this.idle.unref()
      }
    }
  }

  async close() {
    clearTimeout(this.idle)
    const worker = this.worker
    this.worker = undefined
    await worker?.then(active => active.terminate()).catch(() => undefined)
  }
}
