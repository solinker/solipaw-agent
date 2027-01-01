import { randomUUID } from 'node:crypto'
import { samePaginationStep, continuesPagination, type PaginationStep } from '@solipaw/browser-use'

// Owned by one BrowserTask, never stored in chat history. Each dispatch buys exactly
// one navigation and one immediate verification of that exact destination.
export const pageLimit = 20
export class PaginationGrant {
  readonly id = randomUUID()
  private phase: 'approved' | 'navigating' | 'arrived' | 'verified' = 'approved'
  constructor(private step: PaginationStep, private remaining = pageLimit) {
    if (!Number.isSafeInteger(remaining) || remaining < 1 || remaining > 99) throw new Error('翻页范围无效。')
  }

  get progress() { return { id: this.id, remaining: this.remaining } }

  permits(step: PaginationStep) {
    if (this.phase === 'approved') return samePaginationStep(this.step, step)
    return this.phase === 'verified' && this.remaining > 0 && continuesPagination(this.step, step)
  }

  dispatch(step: PaginationStep) {
    if (!this.permits(step)) return false
    this.phase = 'navigating'
    this.step = step
    this.remaining--
    return true
  }

  arrive(url: string) {
    if (this.phase !== 'navigating' || url !== this.step.to) return false
    this.phase = 'arrived'
    return true
  }

  canVerify(url: string) {
    return this.phase === 'arrived' && url === this.step.to
  }

  verified(url: string) {
    if (!this.canVerify(url)) return false
    this.phase = 'verified'
    return this.remaining > 0
  }
}
