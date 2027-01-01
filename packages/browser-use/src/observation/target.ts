// Evaluated in the selected page after approval. Only a fixed status crosses the bridge.
// Keep the action itself ref-based and subject to Playwright's own actionability checks.
export function checkTarget(element: Element) {
  const control = element.closest('label')?.control ?? element
  if (control.closest('input[type=password],input[type=file],[autocomplete~="one-time-code"],[autocomplete*="password"],[autocomplete*="cc-"]'))
    return 'manual'
  const link = element.closest('a[href]')
  if (link && (!(link instanceof HTMLAnchorElement) || !/^https?:$/.test(link.protocol)
    || link.username || link.password || link.hasAttribute('download'))) return 'manual'
  if (!element.isConnected) return 'stale'
  if (control.closest(':disabled,[inert],[aria-disabled="true"]') ||
      !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return 'blocked'

  // A modal can cover a still-valid ref. Test the center of the on-screen portion,
  // descending through shadow hosts. Off-screen items retain Playwright's auto-scroll.
  const rect = element.getBoundingClientRect()
  if (!rect.width || !rect.height) return 'blocked'
  const left = Math.max(0, rect.left), right = Math.min(window.innerWidth, rect.right)
  const top = Math.max(0, rect.top), bottom = Math.min(window.innerHeight, rect.bottom)
  if (right <= left || bottom <= top) return 'ready'
  const x = (left + right) / 2, y = (top + bottom) / 2
  let hit = document.elementFromPoint(x, y)
  while (hit && !element.contains(hit) && hit.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y)
    if (inner === hit) break
    hit = inner
  }
  return hit && element.contains(hit) ? 'ready' : 'blocked'
}
