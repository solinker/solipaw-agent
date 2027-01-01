import type { WorkflowRun, WorkflowStep, WorkflowResult } from '@solipaw/api/desktop'
import { recordedTarget, resolveSnapshotTarget } from '@solipaw/browser-use'
import type { BrowserTask } from './browser-task'

export type RecordedAction = {
  name: string
  args: Record<string, unknown>
  targetLabel?: string
  origin?: string
}

export class StepFailure extends Error {
  constructor(readonly code: NonNullable<WorkflowResult['reason']>) { super(code) }
}

function originOf(value?: string) {
  if (!value || value.length > 320) return ''
  const url = URL.parse(value)
  return url && /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.origin : ''
}

/** Retain no user input, selected values, wait text, element IDs, page snapshots or URL parameters. */
export function capture({ name, targetLabel, origin, args }: RecordedAction): WorkflowStep | undefined {
  const source = originOf(origin)
  switch (name) {
    case 'browser_navigate': {
      const url = typeof args.url === 'string' ? args.url : ''
      const base = originOf(url)
      // A path can contain a private identifier. Leave it for review, never silently replay a different URL.
      return { kind: 'open', url: base && (url === base || url === base + '/') ? url : '' }
    }
    case 'browser_scroll': return { kind: 'scroll', source, direction: args.direction === 'up' ? 'up' : 'down' }
    case 'browser_wait_for': return { kind: 'wait', source, text: '' }
    case 'browser_click':
    case 'browser_hover':
    case 'browser_type':
    case 'browser_select_option': {
      const kind = name === 'browser_select_option' ? 'select' : name === 'browser_type' ? 'type'
        : name === 'browser_hover' ? 'hover' : 'click'
      return { kind, source, ...recordedTarget(targetLabel) }
    }
  }
}

export function runtimeValues(steps: WorkflowStep[], { from, values }: WorkflowRun) {
  const required = steps.flatMap((step, i) => i >= from && (step.kind === 'type' || step.kind === 'select') ? [i] : [])
  const params = new Map(values.map(({ step, text }) => [step, text]))
  if (from >= steps.length || required.length !== values.length || required.some(index => {
    const value = params.get(index)
    if (!value) return true
    if (steps[index].kind !== 'select') return false
    const options = value.split('\n')
    return options.length > 50 || options.some(label => !label.trim() || label.length > 500)
  })) throw new Error('请检查起始步骤与本次运行所需的填写值。')
  return params
}

export function uniqueTarget(snapshot: string, role: string, label: string) {
  const result = resolveSnapshotTarget(snapshot, role, label)
  if ('reason' in result) throw new StepFailure(result.reason)
  return result.ref
}

/** BrowserTask.call passes both tool execution and the subsequent observation through the approval gate. */
export async function replayStep(task: Pick<BrowserTask, 'call' | 'origin'>, step: WorkflowStep, snapshot: string, value?: string) {
  if (step.kind === 'open') return task.call('browser_navigate', { url: step.url })
  function check(expected: string) {
    if (expected && task.origin() !== expected) throw new StepFailure('source')
  }
  check(step.source)
  if (!snapshot || step.kind === 'observe') snapshot = await task.call('browser_snapshot', {})
  check(step.source)
  if (step.kind === 'observe') return snapshot
  if (step.kind === 'wait') return task.call('browser_wait_for', { text: step.text, timeoutMs: 10_000 })
  if (step.kind === 'scroll') return task.call('browser_scroll', { direction: step.direction })
  const target = uniqueTarget(snapshot, step.role, step.label)
  if (step.kind === 'type') return task.call('browser_type', { target, text: value! })
  if (step.kind === 'select') return task.call('browser_select_option', { target, values: value!.split('\n') })
  return task.call(step.kind === 'hover' ? 'browser_hover' : 'browser_click', { target })
}
