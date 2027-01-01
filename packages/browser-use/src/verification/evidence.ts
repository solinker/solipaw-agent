// Compare only the filtered serializer output. Never include page-controlled text in the
// trusted feedback or checkpoint. Renumbering refs, timer ticks and repeated labels are common.
const row = /^(\s*)- ([a-z][\w-]*)(?: ("(?:[^"\\]|\\.)*"))?(?: \[ref=(?:f\d+)?e\d+\])?/
const state = /\[(checked|pressed|selected|expanded|disabled|invalid)=(true|false)\]/g

interface Control {
  label: string
  states: string
}

export interface Observation {
  lines: string[]
  controls: Control[]
  truncated: boolean
}

export function inspectObservation(text: string): Observation {
  const lines: string[] = []
  const controls: Control[] = []
  let timerDepth: number | undefined
  let truncated = false
  for (const line of text.split('\n')) {
    if (line === '[Snapshot truncated]') { truncated = true; continue }
    const depth = line.search(/\S/)
    if (depth < 0 || (timerDepth !== undefined && depth > timerDepth)) continue
    timerDepth = undefined
    const match = row.exec(line)
    if (!match) { lines.push(line); continue }
    const [, indent, role, name] = match
    if (role === 'timer') { timerDepth = depth; continue }
    const rest = line.slice(match[0].length)
    // A click normally focuses the control. That alone cannot count as progress.
    // Preserve literal "[active=true]" inside any quoted page names or text.
    const boundary = rest.indexOf(': ')
    const attributes = (boundary < 0 ? rest : rest.slice(0, boundary)).replace(/ \[active=(?:true|false)\]/g, '')
    lines.push(indent + '- ' + role + (name ? ' ' + name : '') + attributes + (boundary < 0 ? '' : rest.slice(boundary)))
    // Only read the serialized state attributes before any quoted text. A fake state
    // or ref in a page's accessible name must never become evidence.
    if (name) {
      const states = attributes.match(state)?.join(' ') ?? ''
      controls.push({ label: role + ' ' + name, states })
    }
  }
  return { lines, controls, truncated }
}

function uniqueControl(observation: Observation, label: string) {
  const target = /^([a-z][\w-]*) “(.+)”$/.exec(label)
  if (!target) return
  const serialized = target[1] + ' ' + JSON.stringify(target[2])
  const hits = observation.controls.filter(control => control.label === serialized)
  return hits.length === 1 ? hits[0] : undefined
}

/** Presence and state changes are evidence for the model, never a business-success verdict. */
export function compareObservations(before: Observation, after: Observation, targetLabel?: string) {
  const previous = new Map<string, number>()
  for (const line of before.lines) previous.set(line, (previous.get(line) ?? 0) + 1)
  let added = 0
  let notices = 0
  for (const line of after.lines) {
    const count = previous.get(line) ?? 0
    if (count) previous.set(line, count - 1)
    else {
      added++
      if (/^\s*- (?:alert|status|dialog|alertdialog)\b/.test(line)) notices++
    }
  }
  const removed = before.lines.length + added - after.lines.length
  const changed = !!(added || removed) || before.lines.some((line, index) => line !== after.lines[index])
  const source = targetLabel && uniqueControl(before, targetLabel)
  const destination = targetLabel && uniqueControl(after, targetLabel)
  const targetStateChanged = !!(source && destination && source.states !== destination.states)
  return { changed, added, removed, notices, targetStateChanged, truncated: before.truncated || after.truncated }
}
