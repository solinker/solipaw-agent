import type { Admission } from './update-policy'

/** Wait for the core's acknowledgement, even when its last reported browser count was zero.
 * A browser may have opened between the last notification and the policy response. */
export class DesktopAdmission {
  state: Admission = { status: 'checking' }
  private started = false
  private required: Extract<Admission, { minimumVersion: unknown }> | undefined
  constructor(private readonly actions: {
    enter(): void
    restrict(blocked: boolean): void
    block(): void
    changed(): void
  }) {}

  get canUseWorkbench() { return this.state.status === 'allowed' || this.state.status === 'draining' }
  get restricted() { return Boolean(this.required) }

  apply(next: Admission) {
    if (next.status === 'required') {
      const first = !this.required
      this.required = next
      if (this.started && (first || this.state.status === 'draining')) {
        this.state = { ...next, status: 'draining' }
        if (first) this.actions.restrict(true)
      } else this.state = next
    } else {
      if (this.required && this.started) this.actions.restrict(false)
      this.required = undefined
      const enter = next.status === 'allowed' && !this.canUseWorkbench
      this.state = next
      if (enter) {
        this.started = true
        this.actions.enter()
      }
    }
    this.actions.changed()
  }

  browsers(blocked: boolean, count: number) {
    if (!this.required || this.state.status !== 'draining' || !blocked || count > 0) return
    this.state = this.required
    this.actions.changed()
    this.actions.block()
  }
}
