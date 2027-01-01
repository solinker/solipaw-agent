import { eventIterator, oc } from '@orpc/contract'
import { z } from 'zod'
import { browserProgress } from './chat.js'

const id = z.uuid()
const scope = z.string().min(1).max(128)
const time = z.number().int().positive().max(8_000_000_000_000_000)
const line = z.string().trim().max(200).regex(/^[^\p{Cc}\p{Cf}]*$/u)
const stepIndex = z.number().int().min(0).max(39)
const identity = { id, revision: id }

function publicURL(raw: string, originOnly: boolean) {
  if (!/^https?:\/\//i.test(raw) || /[\\?#\p{Cc}\p{Cf}\s]/u.test(raw)) return false
  try {
    const url = new URL(raw)
    return !url.username && !url.password && (!originOnly || raw === url.origin)
  } catch { return false }
}

// Empty fields are allowed only in the transient editor. They mark omitted values that need review.
const source = z.string().max(320).refine(value => !value || publicURL(value, true))
const target = {
  source,
  role: z.string().max(61).regex(/^(?:[a-z][\w-]*)?$/),
  label: line,
}
const step = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('open'), url: z.string().max(2048).refine(value => !value || publicURL(value, false)) }),
  z.strictObject({ kind: z.literal('observe'), source }),
  z.strictObject({ kind: z.literal('wait'), source, text: line }),
  z.strictObject({ kind: z.literal('scroll'), source, direction: z.enum(['up', 'down']) }),
  z.strictObject({ kind: z.literal('click'), ...target }),
  z.strictObject({ kind: z.literal('hover'), ...target }),
  z.strictObject({ kind: z.literal('type'), ...target }),
  z.strictObject({ kind: z.literal('select'), ...target }),
])
export const workflowStepSchema = step.refine(item => {
  if (item.kind === 'open') return !!item.url
  if (item.kind === 'wait') return !!item.text
  return !('role' in item) || (!!item.role && !!item.label)
})
const schedule = z.strictObject({
  nextAt: time, repeat: z.enum(['once', 'hourly', 'daily', 'weekly']),
})
export const workflowDefinitionSchema = z.strictObject({
  name: line.max(80).min(1), profileId: id, schedule: schedule.nullable(),
  steps: z.array(workflowStepSchema).min(1).max(40),
})
// The portable format has no local identity, run state, timer, field values or executable code.
export const workflowScriptSchema = z.strictObject({
  format: z.literal('solipaw.workflow'), version: z.literal(1),
  name: workflowDefinitionSchema.shape.name, steps: workflowDefinitionSchema.shape.steps,
})
const result = z.strictObject({
  startedAt: time, from: stepIndex, verified: z.number().int().min(0).max(40),
  status: z.enum(['running', 'complete', 'stopped', 'interrupted', 'failed']),
  reason: z.enum(['browser', 'missing', 'ambiguous', 'source', 'uncertain', 'timeout']).optional(),
})
export const workflowSchema = workflowDefinitionSchema.extend({
  ...identity, updatedAt: time, last: result.nullable(),
})
const recording = z.strictObject({
  ...identity, profileId: id, updatedAt: time, steps: z.array(step).min(1).max(40), overflow: z.boolean(),
})
const catalog = z.strictObject({
  scope, items: z.array(workflowSchema).max(100), recordings: z.array(recording).max(16),
})
const command = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('save'), definition: workflowDefinitionSchema, previous: z.strictObject(identity).optional(),
    recording: z.strictObject(identity).optional(),
  }),
  z.strictObject({ action: z.literal('delete'), ...identity }),
  z.strictObject({ action: z.literal('discard'), ...identity }),
  z.strictObject({ action: z.literal('skip'), ...identity, occurrence: time }),
])
const run = z.strictObject({
  ...identity, scope, from: stepIndex, occurrence: time.nullable(),
  // Type and selection values supplied at launch never enter the durable definition or execution log.
  values: z.array(z.strictObject({ step: stepIndex, text: z.string().min(1).max(8000) })).max(40),
})
const control = z.strictObject({
  scope, runId: id, action: z.enum(['select', 'approve', 'reject', 'stop']),
  requestId: id.optional(), pageId: id.optional(),
})
const event = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('progress'), runId: id, step: stepIndex, progress: browserProgress }),
  z.strictObject({ type: z.literal('finish'), result }),
])

export type Workflow = z.infer<typeof workflowSchema>
export type WorkflowScript = z.infer<typeof workflowScriptSchema>
export type WorkflowStep = z.infer<typeof step>
export type WorkflowRecording = z.infer<typeof recording>
export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>
export type WorkflowCatalog = z.infer<typeof catalog>
export type WorkflowCommand = z.infer<typeof command>
export type WorkflowRun = z.infer<typeof run>
export type WorkflowControl = z.infer<typeof control>
export type WorkflowEvent = z.infer<typeof event>
export type WorkflowResult = z.infer<typeof result>

export const workflowsContract = {
  list: oc.output(catalog),
  hasRecording: oc.input(z.strictObject({ scope, thread: id })).output(z.boolean()),
  preview: oc.input(z.strictObject({ scope, json: z.string().min(1).max(524_288) })).output(workflowScriptSchema),
  exportScript: oc.input(z.strictObject({ scope, ...identity })).output(workflowScriptSchema),
  change: oc.input(z.strictObject({ scope, command })).output(catalog),
  run: oc.input(run).output(eventIterator(event)),
  control: oc.input(control).output(z.strictObject({ ok: z.boolean() })),
}
