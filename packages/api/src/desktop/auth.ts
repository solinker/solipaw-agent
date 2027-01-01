import { oc } from '@orpc/contract'
import { z } from 'zod'

const pending = z.strictObject({ expiresAt: z.number().int().positive() })
const result = z.enum(['complete', 'waiting', 'error', 'idle'])

/** The verifier, provider tokens and device credentials never cross the renderer bridge. */
export const desktopAuthContract = {
  requestEmailCode: oc.input(z.strictObject({
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    purpose: z.enum(['login', 'register']),
  })).output(pending),
  verifyEmailCode: oc.input(z.strictObject({ code: z.string().regex(/^\d{6}$/) })).output(result),
  githubStart: oc.output(pending),
  loginProgress: oc.output(result),
  cancelLogin: oc.output(z.void()),
}
