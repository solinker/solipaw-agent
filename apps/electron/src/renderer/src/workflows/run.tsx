import { useLayoutEffect, useRef, useState } from 'react'
import { Check, Play, Square } from 'lucide-react'
import type { Workflow, WorkflowControl, WorkflowEvent, WorkflowResult } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { NativeSelect, NativeSelectOption as Option } from '@solipaw/ui/components/native-select'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Textarea } from '@solipaw/ui/components/textarea'
import { Page } from '@/components/page-layout'
import { useCore } from '@/providers/desktop-provider'
import { identity, useWorkflowText } from './labels'

type Progress = Extract<WorkflowEvent, { type: 'progress' }>
type Props = { item: Workflow; scope: string; profile: string; onClose(): void }

export function WorkflowRunner({ item, scope, profile, onClose }: Props) {
  const { client } = useCore()
  const { say, summary, resultText, t } = useWorkflowText()
  const [from, setFrom] = useState(0)
  const [fields, setFields] = useState<Record<number, string>>({})
  const [event, setEvent] = useState<Progress>()
  const [done, setDone] = useState<WorkflowResult>()
  const [running, setRunning] = useState(false)
  const [sent, setSent] = useState<string>()
  const [error, setError] = useState('')
  const active = useRef<{ controller: AbortController; id?: string } | undefined>(undefined)
  const values = item.steps.flatMap((step, i) => i >= from && ['type', 'select'].includes(step.kind)
    ? [{ step: i, text: fields[i] ?? '' }] : [])
  const progress = event?.progress
  const request = progress?.requestId
  const occurrence = item.schedule && item.schedule.nextAt <= Date.now() ? item.schedule.nextAt : null
  useLayoutEffect(() => () => {
    const job = active.current
    if (job?.id) void client.workflows.control({ action: 'stop', scope, runId: job.id }).catch(() => undefined)
    job?.controller.abort()
  }, [client, scope])

  async function start() {
    if (active.current || done) return
    const controller = new AbortController()
    const { signal } = controller
    active.current = { controller }
    setRunning(true)
    setFields({})
    setError('')
    try {
      const stream = await client.workflows.run({ scope, ...identity(item), values, from, occurrence }, { signal })
      for await (const next of stream) {
        if (signal.aborted) return
        if (next.type === 'finish') { setDone(next.result); return }
        active.current.id = next.runId
        setEvent(next)
      }
      throw new Error('Interrupted')
    } catch {
      if (!signal.aborted) setError(say('运行中断或记录已有更新。请检查页面并返回列表刷新。', 'Run interrupted or outdated. Check the page and return to the list.'))
    } finally {
      active.current = undefined
      setRunning(false)
      setEvent(undefined)
    }
  }

  async function control(action: WorkflowControl['action'], pageId?: string) {
    if (!event && action !== 'stop') return
    if (request && sent === request && action !== 'stop') return
    setSent(request)
    try {
      if (!event || !(await client.workflows.control({ scope, runId: event.runId, action, requestId: request, pageId })).ok)
        throw new Error('Expired')
    } catch {
      setError(say('无法确认操作结果。请核实当前页面。', 'Could not confirm the result. Check the current page.'))
      active.current?.controller.abort()
    }
  }
  const title = done ? say('运行结果', 'Run result') : running ? say('正在回放', 'Replaying') : say('确认运行', 'Review run')
  const action = progress?.description
  const label = action?.split(' ')[0]
  return <Page title={title}
    description={say('本机回放无需模型。每一步都要批准，停止或离开不会撤销已执行的操作。', 'Local replay uses no model. Approve each step. Leaving or stopping cannot undo actions.')}
    actions={running
      ? <Button variant="destructive" onClick={() => void control('stop')}><Square />{say('停止', 'Stop')}</Button>
      : <Button variant="outline" onClick={onClose}>{say('返回工作流', 'Back to workflows')}</Button>}>
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div className="space-y-1"><h2 className="font-semibold break-words">{item.name}</h2>
        <p className="text-muted-foreground text-sm">{profile} · {item.steps.length} {say('步', 'steps')}</p>
      </div>
      {error && <p className="text-destructive text-sm" role="alert">{error}</p>}
      {done && <p role="status" className="rounded-xl border p-4 text-sm">{resultText(done)}</p>}
      {!running && !done && !error && <>
        {occurrence && <p className="text-sm">{say('本次将处理已到期任务，中断后不会自动重试。', 'This consumes the due run. Interruptions are never retried automatically.')}</p>}
        {item.last && item.last.status !== 'complete' && <p className="text-warning text-sm">{resultText(item.last)} · {say('请先检查页面，再选择起始步骤。', 'Check the page before choosing where to start.')}</p>}
        <label className="flex flex-wrap items-center gap-2 text-sm">{say('起始步骤', 'Start at')}
          <NativeSelect className="max-w-full" value={String(from)} onChange={e => { setFrom(Number(e.target.value)); setFields({}) }}>
            {item.steps.map((step, i) => <Option key={i} value={i}>{i + 1}. {summary(step).slice(0, 70)}</Option>)}
          </NativeSelect>
        </label>
        {values.length > 0 && <p className="text-muted-foreground text-xs">{say('本次填写值不会保存。请勿输入密码、验证码或支付信息。', 'Values last for one run. Never enter passwords, verification codes or payment details.')}</p>}
      </>}
      {running && <section role="status" className="border-primary/30 bg-card space-y-3 rounded-xl border p-4 text-sm">
        <p className="flex items-center gap-2 font-medium">
          {progress?.phase === 'approval' ? say('等待批准', 'Awaiting approval') : progress?.phase === 'selecting' ? say('选择标签页', 'Select a tab') : <><Spinner />{say('正在运行', 'Running')}</>}
          {event && <span className="text-muted-foreground">{event.step + 1}/{item.steps.length}</span>}
        </p>
        {progress?.origin && <p className="text-muted-foreground break-all">{progress.origin}</p>}
        {label && action && <p className="max-h-36 overflow-auto break-all"><bdi>{t(label) + action.slice(label.length).replace(/[\p{Cf}]/gu, '')}</bdi></p>}
        {progress?.phase === 'selecting' && <div className="grid max-h-64 gap-2 overflow-auto">
          {progress.tabs?.map(tab => <Button key={tab.id} variant="outline" className="h-auto justify-start break-all whitespace-normal"
            disabled={!request || request === sent} onClick={() => void control('select', tab.id)}>{tab.position} · {tab.origin}</Button>)}
        </div>}
        {progress?.phase === 'approval' && <div className="flex flex-wrap gap-2">
          <Button disabled={!request || request === sent} onClick={() => void control('approve')}><Check />{say('批准一次', 'Approve once')}</Button>
          <Button variant="outline" disabled={!request || request === sent} onClick={() => void control('reject')}>{say('拒绝并停止', 'Reject and stop')}</Button>
        </div>}
      </section>}
      <ol className="divide-y rounded-xl border text-sm">
        {item.steps.map((step, i) => <li key={i} className={'space-y-1.5 px-4 py-3 ' + (i < from ? 'opacity-45' : event?.step === i ? 'bg-primary/5' : '')}>
          <p className="break-all">{i + 1}. {summary(step)}</p>
          {'source' in step && step.source && step.kind !== 'observe' && <p className="text-muted-foreground text-xs break-all">{step.source}</p>}
          {i >= from && !running && !done && !error && (step.kind === 'select' || step.kind === 'type') &&
            <Textarea maxLength={8000} autoComplete="off" aria-label={summary(step)}
              placeholder={step.kind === 'select' ? say('每行一个选项名称', 'One option label per line') : say('仅本次填写', 'For this run only')}
              value={fields[i] ?? ''} onChange={e => setFields({ ...fields, [i]: e.target.value })} />}
        </li>)}
      </ol>
      {!done && !running && !error && <Button disabled={values.some(value => !value.text)} onClick={() => void start()}><Play />{say('开始回放', 'Start replay')}</Button>}
    </div>
  </Page>
}
