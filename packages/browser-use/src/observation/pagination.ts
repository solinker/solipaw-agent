import { createHash } from 'node:crypto'
import type { Page } from 'playwright-core'

/** Private to this task. Never put raw URLs (including filters) in model output, logs or checkpoints. */
export type PaginationStep = Readonly<{
  from: string
  to: string
  href: string
  labelDigest: string
  kind: 'path' | 'query'
  current: number
  next: number
}>

// Derive exactly one allowed destination from the host's current page URL. Preserve every other
// byte, including query order and encoding. Never infer authority from an accessible name or role.
function successor(from: string) {
  const url = URL.parse(from)
  if (!url || url.href !== from || from.length > 4096 || !/^https?:$/.test(url.protocol) ||
      url.username || url.password || from.includes('#') || from.endsWith('?') || url.search.includes(';')) return
  const keys = Array.from(url.searchParams.keys(), key => key.toLowerCase())
  if (new Set(keys).size !== keys.length) return
  const path = /\/([1-9]\d*)$/.exec(url.pathname)
  const query = /(?:^\?|&)page=([1-9]\d*)(?=&|$)/.exec(url.search)
  if (path && keys.includes('page')) return
  const decimal = (query ?? path)?.[1]
  if (!decimal) return
  const current = Number(decimal)
  const next = current + 1
  if (!Number.isSafeInteger(next)) return
  const kind = query ? 'query' as const : 'path' as const
  const end = from.length - url.search.length + (query ? query.index + query[0].length : 0)
  const to = from.slice(0, end - decimal.length) + next + from.slice(end)
  if (to.length > 4096) return
  return { from, to, kind, current, next }
}

// Inspect only link metadata. Ambiguous and special-purpose links still require normal approval.
// The caller navigates to the host-derived destination. It must never replay a DOM click on our behalf.
function ordinaryLink(element: Element) {
  if (!(element instanceof HTMLAnchorElement) || !element.isConnected || element.getRootNode() !== document ||
      document.querySelector('base[href],base[target]') || !element.hasAttribute('href') ||
      element.matches('[download],[target],[ping],[attributionsrc],[aria-labelledby],[role]:not([role="link"])') ||
      element.closest('form,[contenteditable],[inert],[aria-disabled="true"],[aria-hidden="true"]') ||
      element.querySelector('input,textarea,select,button,[contenteditable],[aria-label],[aria-labelledby]') ||
      element.getAttributeNames().some(name => name.startsWith('on')) || element.onclick ||
      !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return
  const href = element.getAttribute('href')
  if (!href || href.length > 4096) return
  const label = element.innerText.trim()
  if (!label || label.length > 120 || (element.hasAttribute('aria-label') && element.getAttribute('aria-label') !== label)) return
  const resolved = element.href
  const links = document.querySelectorAll('a[href]')
  if (links.length > 5000) return
  for (const other of Array.from(links)) if (other !== element && other instanceof HTMLAnchorElement && other.href === resolved) return
  return { href, resolved, label }
}

export async function paginationStep(page: Page, ref: string, signal?: AbortSignal): Promise<PaginationStep | undefined> {
  signal?.throwIfAborted()
  const step = successor(page.url())
  if (!step || !/^(?:f\d+)?e\d+$/.test(ref)) return
  try {
    const handle = await page.getByRef(ref).elementHandle({ timeout: 1500, signal })
    try {
      if (await handle.ownerFrame() !== page.mainFrame()) return
      const link = await handle.evaluate(ordinaryLink)
      if (!link || typeof link.href !== 'string' || link.href.length > 4096 || link.resolved !== step.to ||
          typeof link.label !== 'string' || !link.label.trim() || link.label.length > 120 || /[\p{Cc}\p{Cf}]/u.test(link.label) ||
          /[\s\p{Cc}\p{Cf}\\#]/u.test(link.href) || link.href.startsWith('//') ||
          URL.parse(link.href, step.from)?.href !== step.to || page.url() !== step.from) return
      const labelDigest = createHash('sha256').update(link.label).digest('base64url')
      return Object.freeze({ ...step, href: link.href, labelDigest })
    } finally {
      await handle.dispose().catch(() => undefined)
    }
  } catch {
    return
  } finally {
    signal?.throwIfAborted()
  }
}

export function samePaginationStep(a: PaginationStep, b?: PaginationStep) {
  return !!b && a.from === b.from && a.to === b.to && a.href === b.href &&
    a.labelDigest === b.labelDigest && a.kind === b.kind && a.current === b.current && a.next === b.next
}

export function continuesPagination(previous: PaginationStep, candidate: PaginationStep) {
  return previous.to === candidate.from && previous.labelDigest === candidate.labelDigest &&
    previous.next === candidate.current && previous.kind === candidate.kind &&
    successor(previous.from)?.to === previous.to && successor(candidate.from)?.to === candidate.to
}
