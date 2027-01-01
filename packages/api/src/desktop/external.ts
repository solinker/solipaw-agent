import { eventIterator, oc } from '@orpc/contract'
import { z } from 'zod'
import { pageControl, browserProgress } from './chat.js'

const id = z.uuid()
const scope = z.string().min(1).max(128)
// The only copy of the pairing credential leaves Core via the owning window's stream.
const externalEvent = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('progress'), progress: browserProgress }),
  z.strictObject({ type: z.literal('ready'), session: z.string().regex(/^\d{1,5}\.[\w-]{43}$/), expiresAt: z.int() }),
  z.strictObject({ type: z.literal('closed'), message: z.string().max(300) }),
])
export type ExternalEvent = z.infer<typeof externalEvent>
export const externalContract = {
  connect: oc.input(z.strictObject({ scope, id, profileId: id })).output(eventIterator(externalEvent)),
  control: oc.input(pageControl.omit({ replyId: true })).output(z.strictObject({ ok: z.boolean() })),
  stop: oc.input(z.strictObject({ scope, id })).output(z.strictObject({ ok: z.boolean() })),
}
