import { createAPIClient } from '@solipaw/contracts'
import { expireSession, sessionSignal } from './client-session'

export { RequestError } from '@solipaw/contracts'
const client = createAPIClient({
  fetch: (path, options) => {
    // This client carries the application cookie and must only address our own API.
    if (!path.startsWith('/api/') || path.includes('\\'))
      throw new Error('Invalid application API path')
    return fetch(path, options)
  },
  sessionSignal,
  onAuthRequired: expireSession,
})
export const api = client.json
