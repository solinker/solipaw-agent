/** Anchor the delay to the server clock. Changes beyond the browser's timer limit need no intermediate fetch. */
export function scheduleAt(asOf: string, target: string | null, refresh: () => void) {
  if (target === null) return
  const maxDelay = 2_147_483_647
  const delay = Date.parse(target) - Date.parse(asOf)
  const deadline = Date.now() + delay
  let timer: ReturnType<typeof setTimeout>
  const schedule = () => {
    const remaining = Math.max(0, deadline - Date.now())
    timer = remaining > maxDelay ? setTimeout(schedule, maxDelay) : setTimeout(refresh, remaining)
  }
  schedule()
  return () => clearTimeout(timer)
}
