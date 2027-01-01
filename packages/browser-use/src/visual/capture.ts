import type { ElementHandle, JSHandle, Page } from 'playwright-core'
import type { renderSnapshot } from '../observation/snapshot.js'
import { discoverVisualTargets } from '../observation/visual-targets.js'

type Surface = ElementHandle<HTMLCanvasElement | HTMLImageElement>
const privateAreas = 'iframe,frame,object,embed,video,input,textarea,select,[contenteditable],[role="textbox"],[role="searchbox"]'
const stale = () => new Error('区域已变化、被遮挡或包含敏感控件，请重新观察或手动核对。')

async function bounds(handle: Surface) {
  return handle.evaluate((element, privateAreas) => {
    if (!element.isConnected || element.ownerDocument !== document || element.closest('form,label,button,[inert],[aria-hidden="true"]') ||
        !element.matches('canvas,img') || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return
    const rect = element.getBoundingClientRect()
    const x = Math.ceil(rect.left), y = Math.ceil(rect.top)
    const width = Math.floor(rect.right) - x, height = Math.floor(rect.bottom) - y
    if (x < 0 || y < 0 || width < 8 || height < 8 || width > 1600 || height > 1200 || width * height > 1_000_000 ||
        x + width > window.innerWidth || y + height > window.innerHeight) return
    for (const node of Array.from(document.querySelectorAll(privateAreas))) {
      const box = node.getBoundingClientRect()
      if (box.width && box.height && box.left < x + width && box.right > x && box.top < y + height && box.bottom > y) return
    }
    for (const dx of [1, width / 2, width - 1]) for (const dy of [1, height / 2, height - 1])
      if (document.elementFromPoint(x + dx, y + dy) !== element) return
    return { x, y, width, height, scrollX: window.scrollX, scrollY: window.scrollY,
      kind: element.localName }
  }, privateAreas)
}

type Box = NonNullable<Awaited<ReturnType<typeof bounds>>>
type Target = { handle: Surface; box: Box; label: string; source?: JSHandle<{ url: string }> }
const matches = (box: Box, current?: Box) => !!current && JSON.stringify(box) === JSON.stringify(current)

/** Pixel reads have a separate, per-action approval. Only short-lived handles leave discovery. */
export class VisualTargets {
  private targets = new Map<string, Target>()

  get size() { return this.targets.size }
  label(ref: string) { return this.targets.get(ref)?.label }

  async discover(page: Page, snapshot: ReturnType<typeof renderSnapshot>, current: () => boolean, signal?: AbortSignal) {
    const handles = await discoverVisualTargets(page, signal)
    const lines: string[] = []
    try {
      if (!handles.size) return ''
      // Associate only real DOM identities from the very same approved AX observation.
      // Never infer an action target from OCR text, pixel proximity or page-provided IDs.
      const candidates = snapshot.records.filter(item => item.ref && ['img', 'image', 'canvas'].includes(item.role)).slice(0, 12)
      const surfaces = [...handles.values()]
      const sameNodes = new Map<Surface, string>()
      await Promise.all(candidates.map(async item => {
        const ref = item.ref!
        const index = await page.getByRef(ref).evaluate((element, surfaces) => surfaces.findIndex(other => other === element),
          surfaces, { timeout: 600 }).catch(() => -1)
        if (index >= 0) sameNodes.set(surfaces[index], ref)
      }))
      for (const [ref, handle] of handles) {
        if (!current()) throw stale()
        const box = await bounds(handle)
        if (!box) continue
        if (!current()) throw stale()
        const linked = sameNodes.get(handle)
        const label = ref + ' · ' + box.kind + ' · ' + box.width + '×' + box.height + ' @ ' + box.x + ',' + box.y +
          (linked ? ' · ' + linked + ' · ' + snapshot.refs.get(linked) : '')
        // Retain a comparison handle in the page. Data URLs and signed image sources never cross the bridge.
        const source = box.kind === 'img'
          ? await handle.evaluateHandle(element => ({ url: (element as HTMLImageElement).currentSrc })) : undefined
        if (!current()) {
          await source?.dispose().catch(() => undefined)
          throw stale()
        }
        this.targets.set(ref, { handle, box, label, source })
        handles.delete(ref)
        lines.push(label)
      }
      return lines.length ? '\nVisual regions (read only):\n' + lines.join('\n') : ''
    } finally {
      await Promise.allSettled([...handles.values()].map(handle => handle.dispose()))
    }
  }

  async capture(page: Page, ref: string, signal?: AbortSignal) {
    const target = this.targets.get(ref)
    if (!target) throw stale()
    const { handle, box } = target
    const check = async () => {
      const current = await bounds(handle).catch(() => undefined)
      if (target.source && !await handle.evaluate((node, source) =>
        (node as HTMLImageElement).currentSrc === source.url, target.source).catch(() => false)) throw stale()
      signal?.throwIfAborted()
      if (this.targets.get(ref) !== target || !matches(box, current)) throw stale()
    }
    await check()
    const { x, y, width, height } = box
    const png = await page.screenshot({
      type: 'png', clip: { x, y, width, height }, scale: 'css', timeout: 4000,
      mask: [page.locator(privateAreas)], maskColor: '#000000',
    }).catch(() => { throw stale() })
    await check()
    if (png.length > 2_000_000 || png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) throw stale()
    return png
  }

  clear() {
    for (const { handle, source } of this.targets.values()) {
      void handle.dispose().catch(() => undefined)
      void source?.dispose().catch(() => undefined)
    }
    this.targets.clear()
  }
}
