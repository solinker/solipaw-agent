/** Approval labels can omit or abbreviate page text. Only complete, non-sensitive labels can be recorded. */
export function recordedTarget(targetLabel?: string) {
  const parts = /^([a-z][\w-]{0,60})(?: “(.{1,36})”)?$/u.exec(targetLabel ?? '')
  const label = parts?.[2] ?? ''
  return {
    role: parts?.[1] ?? '',
    label: label.length < 36 && !/@|:\/\/|\d{5}|[\p{Cc}\p{Cf}]/u.test(label) ? label : '',
  }
}

type ReplayTarget = { ref: string } | { reason: 'missing' | 'ambiguous' }

/** Only literal rows from the snapshot serializer count. A partial view cannot establish uniqueness. */
export function resolveSnapshotTarget(snapshot: string, role: string, label: string): ReplayTarget {
  const prefix = '- ' + role + ' ' + JSON.stringify(label) + ' [ref='
  let ref: string | undefined
  for (const row of snapshot.split('\n')) {
    if (row === '[Snapshot truncated]' || row.startsWith('[Partial snapshot')) return { reason: 'ambiguous' }
    const line = row.trimStart()
    if (!line.startsWith(prefix)) continue
    const match = /^((?:f\d+)?e\d+)\]/.exec(line.slice(prefix.length))
    if (!match) continue
    if (ref) return { reason: 'ambiguous' }
    ref = match[1]
  }
  return ref ? { ref } : { reason: 'missing' }
}
