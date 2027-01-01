import { randomUUID } from 'node:crypto'
import { EventEmitter, on } from 'node:events'
import {
  workflowSchema, workflowScriptSchema, type Workflow, type WorkflowRecording, type WorkflowCommand, type WorkflowControl,
  type WorkflowCatalog, type WorkflowEvent, type WorkflowResult, type WorkflowRun,
} from '@solipaw/api/desktop'
import type { KeyValueRepository } from '../storage/repositories'
import type { BrowserTask, BrowserTasks } from './browser-task'
import { capture, replayStep, runtimeValues, StepFailure, type RecordedAction } from './workflows-steps'

type Identity = Pick<Workflow, 'id' | 'revision'>
type Job = { scope: string; id: string; task: BrowserTask; abort: AbortController }
const key = (scope: string, id = '') => 'workflow:' + scope + ':' + id
const notice = (scope: string, id: string) => 'workflow-notice:' + scope + ':' + id
const stale = () => new Error('工作流或录制内容已变化，请刷新后再操作。')

function due(item: Workflow, now: number) {
  return item.schedule && item.schedule.nextAt <= now ? item.schedule.nextAt : null
}

// Consume a due occurrence before opening a browser. A crash, refusal or offline period cannot replay it.
function advance(item: Workflow, now: number, occurrence: number | null) {
  if (occurrence !== due(item, now)) throw stale()
  if (!occurrence || !item.schedule) return
  const { repeat } = item.schedule
  if (repeat === 'once') item.schedule = null
  else {
    const interval = { hourly: 1, daily: 24, weekly: 168 }[repeat] * 3_600_000
    item.schedule.nextAt += (1 + Math.floor((now - occurrence) / interval)) * interval
  }
}

export class Workflows {
  private readonly recordings = new Map<string, WorkflowRecording>()
  private readonly jobs = new Map<string, Job>()
  private readonly timer: NodeJS.Timeout
  private closed = false
  private generation = 0

  constructor(
    private readonly store: KeyValueRepository, private readonly tasks: BrowserTasks,
    private readonly currentScope: () => Promise<string>, private readonly notify: (title: string, body: string) => void,
    private readonly clock: () => number = Date.now,
  ) {
    this.timer = setInterval(() => {
      this.prune()
      void this.tick().catch(() => { /* A locked workspace is rechecked on the next tick. */ })
    }, 15_000)
    this.timer.unref()
  }

  private all(scope: string) {
    return this.store.entries<Workflow>(key(scope)).map(row => workflowSchema.parse(row.value))
  }

  async tick() {
    const generation = this.generation
    const scope = await this.currentScope()
    if (generation !== this.generation || this.closed) return
    let count = 0
    for (const item of this.all(scope)) {
      const time = due(item, this.clock())
      if (!time || this.running(scope, item.id)) continue
      const slot = notice(scope, item.id)
      if (this.store.get<number>(slot) === time) continue
      this.store.set(slot, time)
      count++
    }
    // No profile, URL, task name or page text goes to the OS notification center.
    if (count) this.notify('SoliPaw', '定时任务已到期。请在「工作流」中确认运行或跳过。')
  }

  reset() {
    this.generation++
    this.recordings.clear()
    for (const job of this.jobs.values()) job.abort.abort()
  }
  close() {
    clearInterval(this.timer)
    this.closed = true
    this.reset()
  }
  forget(scope: string, thread: string) { this.recordings.delete(key(scope, thread)) }
  hasRecording(scope: string, thread: string) {
    this.prune()
    return this.recordings.has(key(scope, thread))
  }
  private prune() {
    const cutoff = this.clock() - 30 * 60_000
    for (const [id, entry] of this.recordings) if (entry.updatedAt <= cutoff) this.recordings.delete(id)
  }

  record(scope: string, thread: string, profileId: string, action: RecordedAction) {
    if (this.closed) return
    const step = capture(action)
    if (!step) return
    this.prune()
    const index = key(scope, thread)
    const previous = this.recordings.get(index)
    const recording: WorkflowRecording = previous?.profileId === profileId ? previous : {
      id: thread, profileId, revision: randomUUID(), updatedAt: this.clock(), steps: [], overflow: false,
    }
    if (recording.steps.length >= 40) recording.overflow = true
    else recording.steps.push(step)
    recording.updatedAt = this.clock()
    recording.revision = randomUUID()
    this.recordings.delete(index)
    this.recordings.set(index, recording)
    if (this.recordings.size > 16) this.recordings.delete(this.recordings.keys().next().value!)
  }

  private running(scope: string, id: string) {
    return Array.from(this.jobs.values()).some(job => job.scope === scope && job.id === id)
  }

  list(scope: string): WorkflowCatalog {
    this.prune()
    const items = this.all(scope).sort((a, b) => b.updatedAt - a.updatedAt)
    for (const item of items) {
      if (item.last?.status === 'running' && !this.running(scope, item.id)) item.last.status = 'interrupted'
    }
    return {
      scope, items,
      recordings: Array.from(this.recordings).filter(([k]) => k.startsWith(key(scope))).map(([, item]) => structuredClone(item)).reverse(),
    }
  }

  private read(scope: string, { id, revision }: Identity) {
    const item = this.store.get<Workflow>(key(scope, id))
    if (this.running(scope, id) || item?.revision !== revision) throw stale()
    return workflowSchema.parse(item)
  }

  preview(json: string) {
    try {
      if (Buffer.byteLength(json) > 524_288) throw new Error()
      return workflowScriptSchema.parse(JSON.parse(json))
    } catch {
      throw new Error('仅支持不超过 512 KB 的 SoliPaw v1 工作流脚本。')
    }
  }

  exportScript(scope: string, identity: Identity) {
    const { name, steps } = this.read(scope, identity)
    return workflowScriptSchema.parse({ format: 'solipaw.workflow', version: 1, name, steps })
  }

  private review(scope: string, { id, revision }: Identity) {
    this.prune()
    if (this.recordings.get(key(scope, id))?.revision !== revision) throw stale()
  }

  private save(scope: string, item: Workflow) {
    item.updatedAt = this.clock()
    item.revision = randomUUID()
    this.store.set(key(scope, item.id), workflowSchema.parse(item))
  }

  change(scope: string, command: WorkflowCommand) {
    const now = this.clock()
    switch (command.action) {
      case 'discard':
        this.review(scope, command)
        this.forget(scope, command.id)
        break
      case 'save': {
        if (command.recording) this.review(scope, command.recording)
        const previous = command.previous ? this.read(scope, command.previous) : undefined
        if (!previous && this.all(scope).length >= 100) throw new Error('此工作空间最多保存 100 个工作流。')
        const nextAt = command.definition.schedule?.nextAt
        if (nextAt && nextAt <= now && nextAt !== previous?.schedule?.nextAt)
          throw new Error('请将首次运行时间设在未来。')
        const id = previous?.id ?? randomUUID()
        const unchanged = previous && previous.profileId === command.definition.profileId
          && JSON.stringify(previous.steps) === JSON.stringify(command.definition.steps)
        this.save(scope, {
          ...command.definition, id, updatedAt: now, revision: randomUUID(),
          last: unchanged ? previous.last : null,
        })
        if (command.recording) this.forget(scope, command.recording.id)
        break
      }
      case 'skip': {
        const item = this.read(scope, command)
        advance(item, now, command.occurrence)
        this.save(scope, item)
        break
      }
      case 'delete':
        this.read(scope, command)
        this.store.transaction(() => {
          this.store.remove(key(scope, command.id))
          this.store.remove(notice(scope, command.id))
        })
        break
    }
    return this.list(scope)
  }

  control(input: WorkflowControl) {
    const job = this.jobs.get(input.runId)
    if (!job || input.scope !== job.scope || job.abort.signal.aborted) return false
    if (input.action === 'stop') {
      job.abort.abort()
      return true
    }
    if (!input.requestId) return false
    return job.task.control({
      scope: input.scope, action: input.action, requestId: input.requestId, pageId: input.pageId,
      id: job.id, replyId: input.runId,
    })
  }

  async *run(input: WorkflowRun, lifetime: AbortSignal): AsyncGenerator<WorkflowEvent> {
    const { scope, id, from } = input
    const generation = this.generation
    if (scope !== await this.currentScope() || generation !== this.generation || this.closed) throw stale()
    lifetime.throwIfAborted()
    const item = this.read(scope, input)
    const params = runtimeValues(item.steps, input)
    const runId = randomUUID()
    const abort = new AbortController()
    const timeout = AbortSignal.timeout(15 * 60_000)
    const signal = AbortSignal.any([lifetime, abort.signal, timeout])
    const task = this.tasks.create(scope, runId, item.profileId, () => abort.abort())
    const result: WorkflowResult = { status: 'running', startedAt: this.clock(), from, verified: 0 }
    advance(item, result.startedAt, input.occurrence)
    item.last = result
    this.save(scope, item)
    this.jobs.set(runId, { scope, id, task, abort })

    const channel = new EventEmitter()
    const events = on(channel, 'event')
    const send = (event: WorkflowEvent) => channel.emit('event', event)
    const save = () => { if (!this.closed) this.save(scope, item) }
    let step = from
    const execute = async () => {
      let opened = false
      try {
        await task.open(signal, progress => send({ type: 'progress', runId, step, progress }))
        opened = true
        let snapshot = ''
        for (step = from; step < item.steps.length; step++) {
          signal.throwIfAborted()
          snapshot = await replayStep(task, item.steps[step], snapshot, params.get(step))
          signal.throwIfAborted()
          result.verified++
          save()
        }
        result.status = 'complete'
      } catch (cause) {
        if (timeout.aborted) { result.status = 'failed'; result.reason = 'timeout' }
        else if (signal.aborted) result.status = 'stopped'
        else {
          result.status = 'failed'
          result.reason = cause instanceof StepFailure ? cause.code : opened ? 'uncertain' : 'browser'
        }
      } finally {
        params.clear()
        await task.close().catch(() => undefined)
        this.tasks.forget(scope, runId)
        this.jobs.delete(runId)
        try { save() } catch { result.status = 'interrupted' }
        send({ type: 'finish', result })
      }
    }
    const done = execute()
    try {
      for await (const [event] of events) {
        yield event
        if (event.type === 'finish') break
      }
    } finally {
      abort.abort()
      await done
      await events.return?.()
    }
  }
}
