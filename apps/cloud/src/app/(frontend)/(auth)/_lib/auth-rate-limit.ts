const defaultWaitSeconds = 60

/** The API client has already normalized and bounded Retry-After and response-body values. */
export function retryAfterDeadline(seconds: number | undefined, now: number): number {
  return now + (seconds ?? defaultWaitSeconds) * 1000
}

export function remainingWaitSeconds(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000))
}
