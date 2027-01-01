import type { ElementHandle, Page } from 'playwright-core'

type VisualHandle = ElementHandle<HTMLImageElement | HTMLCanvasElement>
const sequences = new WeakMap<Page, number>()

/**
 * Find visible image surfaces that may be missing from the accessibility tree.
 * No pixels or URLs are read. Callers own the returned handles and must dispose
 * them on invalidation. Visual ids are never aliases for actionable refs.
 */
export async function discoverVisualTargets(page: Page, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const found = await page.locator('html').evaluateHandle(root => {
    const candidates = root.querySelectorAll<HTMLImageElement | HTMLCanvasElement>('img,canvas')
    const surfaces = []
    for (let i = 0; i < Math.min(candidates.length, 2048) && surfaces.length < 12; i++) {
      const item = candidates[i]
      if (!item.isConnected || item.closest('form,label,button,[contenteditable],[aria-hidden="true"],[inert],[role="textbox"]')) continue
      if (!item.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
      const rect = item.getBoundingClientRect()
      if (rect.width < 8 || rect.height < 8 || rect.left < 0 || rect.top < 0 ||
          rect.right > window.innerWidth || rect.bottom > window.innerHeight) continue
      if (document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) !== item) continue
      surfaces.push(item)
    }
    return surfaces
  }, undefined, { timeout: 1500, signal })
  const targets = new Map<string, VisualHandle>()
  try {
    signal?.throwIfAborted()
    const properties = await found.getProperties()
    let id = sequences.get(page) ?? 0
    for (const [key, handle] of properties) {
      const element = handle.asElement() as VisualHandle | null
      if (!element || !/^\d+$/.test(key) || targets.size >= 12) {
        await handle.dispose()
        continue
      }
      targets.set('v' + ++id, element)
    }
    sequences.set(page, id)
    signal?.throwIfAborted()
    return targets
  } catch (error) {
    await Promise.allSettled(Array.from(targets.values(), handle => handle.dispose()))
    throw error
  } finally {
    await found.dispose().catch(() => undefined)
  }
}
