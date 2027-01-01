import type { ElementHandle, Page } from 'playwright-core'
import type { Viewport } from './location.js'

/** Wait for a short quiet interval within the approved root. Continuously
 * updating pages must still be inspectable. This does not verify success. */
export async function waitForStable(page: Page, signal?: AbortSignal, root?: ElementHandle<Element>) {
  signal?.throwIfAborted()
  const state = await page.waitForFunction(element => new Promise<Viewport>(resolve => {
    const scope = element ?? document
    const started = performance.now()
    let changed = started
    const observer = new window.MutationObserver(() => { changed = performance.now() })
    observer.observe(scope, { childList: true, subtree: true, characterData: true,
      attributeFilter: ['aria-busy', 'aria-expanded', 'aria-checked', 'aria-selected', 'disabled', 'hidden'] })
    const timer = window.setInterval(() => {
      const now = performance.now()
      if (now - started < 500 && (now - changed < 80 || document.readyState === 'loading' ||
        element?.matches('[aria-busy="true"]') || scope.querySelector('[aria-busy="true"]'))) return
      observer.disconnect()
      window.clearInterval(timer)
      resolve({ width: window.innerWidth, height: window.innerHeight })
    }, 20)
  }), root, { timeout: 1500, signal })
  try {
    signal?.throwIfAborted()
    return await state.jsonValue()
  } finally {
    await state.dispose()
  }
}
