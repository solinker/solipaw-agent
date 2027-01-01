// UTF-16 units are a proxy, not provider token accounting. Reserve room for the
// configured output and protocol overhead, then tighten the projection near handoff.
export function browserBudget(contextWindow: number, maxOutput: number, remaining: number): number {
  if (!Number.isSafeInteger(contextWindow) || contextWindow <= 0 || !Number.isSafeInteger(maxOutput) || maxOutput < 0)
    return 0
  const available = Math.min(128_000, Math.max(0, contextWindow - maxOutput))
  const allowance = remaining > 3 ? 0.8 : remaining > 1 ? 0.7 : 0.6
  return Math.floor(available * allowance)
}
