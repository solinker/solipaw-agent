import type { JSHandle, Page } from 'playwright-core'

// Installed during an authorized observation. Only a boolean crosses back to the host.
// No page globals, page text, field values or mutation history are retained.
function watch(region?: Element) {
  const scope = region ?? document
  const state = { dirty: false }
  const notices = 'output,dialog,[role="status"],[role="alert"],[role="dialog"],[role="alertdialog"],[aria-live]'
  const ignored = 'script,style,noscript,template,textarea,[contenteditable],[role="timer"]'
  const observer = new window.MutationObserver(changes => {
    for (const change of changes) {
      const target = change.target instanceof Element ? change.target : change.target.parentElement
      if (target?.closest(ignored)) continue
      // A status may appear solely because a class changed on it or a containing panel.
      // Other class/style churn (animations, focus rings) says little about the result.
      if ((change.attributeName === 'class' || change.attributeName === 'style') &&
          !target?.closest(notices) && !target?.querySelector(notices)) continue
      if (change.type === 'childList' && [...Array.from(change.addedNodes), ...Array.from(change.removedNodes)]
        .every(node => node.nodeType === 8 || (node instanceof Element && node.matches(ignored)))) continue
      if (change.type !== 'attributes' && target?.closest('[hidden],[aria-hidden="true"]')) continue
      state.dirty = true
      observer.disconnect()
      break
    }
  })
  const options = {
    subtree: true, childList: true, characterData: true,
    attributeFilter: ['class', 'style', 'hidden', 'inert', 'disabled', 'checked', 'selected', 'open', 'role', 'href',
      'aria-busy', 'aria-hidden', 'aria-invalid', 'aria-disabled', 'aria-expanded', 'aria-checked',
      'aria-pressed', 'aria-selected', 'aria-label', 'aria-labelledby', 'aria-describedby'],
  }
  // A subtree observer does not cross a shadow boundary, but the accessibility tree does.
  // Keep the evaluated function self-contained under both tsx and production bundling.
  const roots: (Document | Element | ShadowRoot)[] = [scope]
  for (const root of roots) {
    observer.observe(root, options)
    if (root instanceof Element && root.shadowRoot) roots.push(root.shadowRoot)
    for (const element of Array.from(root.querySelectorAll('*'))) {
      if (element.shadowRoot) roots.push(element.shadowRoot)
    }
  }
  return { observer, state, scope, region }
}

type Watcher = JSHandle<ReturnType<typeof watch>>
async function release(handle: Watcher) {
  await handle.evaluate(watcher => watcher.observer.disconnect()).catch(() => undefined)
  await handle.dispose().catch(() => undefined)
}

/** Each page or scoped read supersedes the preceding watcher, including reads interrupted by navigation. */
export class ObservationFreshness {
  private handle?: Watcher
  private version = 0
  private cleanup = Promise.resolve()

  async begin(page: Page, within?: string, signal?: AbortSignal) {
    this.clear()
    const version = this.version
    signal?.throwIfAborted()
    const handle = await (within
      ? page.getByRef(within).evaluateHandle(watch, undefined, { timeout: 1500, signal })
      : page.evaluateHandle(watch, undefined)).catch(() => undefined)
    if (!handle) return
    if (signal?.aborted || version !== this.version) {
      await release(handle)
      return
    }
    this.handle = handle
  }

  async current() {
    const handle = this.handle
    if (!handle) return false
    const valid = await handle.evaluate(({ state, scope, region }) =>
      !state.dirty && scope.isConnected && !region?.closest('[hidden],[aria-hidden="true"]')).catch(() => false)
    return valid === true && this.handle === handle
  }

  clear() {
    this.version++
    const handle = this.handle
    this.handle = undefined
    if (handle) this.cleanup = Promise.all([this.cleanup, release(handle)]).then(() => undefined)
  }

  close() {
    this.clear()
    return this.cleanup
  }
}
