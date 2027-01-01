import type { PageHistory } from './pages.js'
import { browserToolPermission, isBase } from '../tools/registry.js'

// Pi can send its whole in-memory transcript repeatedly. Project only older browser
// outputs. The original messages, user goals, tool calls, signatures and call IDs stay intact.
type Result = { role: 'toolResult'; toolName: string; isError?: boolean; content: unknown[] }

function browserResult(value: unknown): value is Result {
  return !!value && typeof value === 'object' && 'role' in value && value.role === 'toolResult' &&
    'toolName' in value && typeof value.toolName === 'string' && !!browserToolPermission(value.toolName) &&
    'content' in value && Array.isArray(value.content)
}

const size = (value: unknown) => JSON.stringify(value)?.length ?? 0
const image = (part: unknown) => !!part && typeof part === 'object' && 'type' in part && part.type === 'image'

/**
 * The character budget is soft: never split call/result pairs, drop the last result,
 * or truncate the active page's references to force a fit. No network or disk access.
 */
export function compactBrowserContext<T>(messages: readonly T[], maxChars: number, keepLastImage = true, pages?: PageHistory): T[] {
  const projected = messages.slice()
  let lastResult = -1
  let latestObservation = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (!browserResult(message)) continue
    if (lastResult < 0) lastResult = i
    if (!message.isError && isBase(message.toolName)) {
      latestObservation = i
      break
    }
  }
  if (lastResult < 0) return projected

  // An intervening navigation/handoff also revokes the most recent image, even if
  // no subsequent tool call made it into the transcript. Do this before budgeting.
  for (let i = 0; i <= lastResult; i++) {
    const message = projected[i]
    if (!browserResult(message) || !message.content.some(image)) continue
    if (keepLastImage && i === lastResult && !message.isError) continue
    const content = message.content.filter(part => !image(part))
    content.push({ type: 'text', text: '[Prior browser image omitted.]' })
    projected[i] = { ...message, content }
  }
  // On a journey, replace superseded snapshots with the exact approved facts.
  // Do this before resorting to omission under pressure. Keep the latest refs,
  // errors and read/query pairs intact, and never mutate Pi's own transcript.
  if (pages && pages.count > 1) {
    for (let i = 0; i < latestObservation; i++) {
      const message = projected[i]
      if (!browserResult(message) || message.isError || !isBase(message.toolName)) continue
      const part = message.content.at(-1)
      if (!part || typeof part !== 'object' || !('text' in part) || typeof part.text !== 'string') continue
      const excerpt = pages.previous(part.text)
      if (excerpt) projected[i] = { ...message, content: [{ type: 'text', text: excerpt }] }
    }
  }
  if (maxChars === Infinity) return projected
  if (!Number.isFinite(maxChars)) maxChars = 0
  let excess = size(projected) - Math.max(0, maxChars)
  for (let i = 0; excess > 0 && i < lastResult; i++) {
    const message = projected[i]
    if (i === latestObservation || !browserResult(message)) continue
    const content = [{
      type: 'text',
      text: message.isError
        ? '[Older browser tool failed. Inspect before proceeding and never repeat an uncertain action.]'
        : '[Older browser output omitted. Never reuse old references or replay actions.]',
    }]
    const saved = size(message.content) - size(content)
    if (saved <= 0) continue
    projected[i] = { ...message, content }
    excess -= saved
  }
  return projected
}
