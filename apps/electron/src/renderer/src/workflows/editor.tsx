import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from 'lucide-react'
import type { Workflow, WorkflowCommand, WorkflowDefinition, WorkflowRecording, WorkflowScript, WorkflowStep } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { NativeSelect, NativeSelectOption as Option } from '@solipaw/ui/components/native-select'
import { Page } from '@/components/page-layout'
import { identity, type Profile, useWorkflowText } from './labels'

type Kind = WorkflowStep['kind']
type Schedule = NonNullable<WorkflowDefinition['schedule']>
function blank(kind: Kind): WorkflowStep {
  switch (kind) {
    case 'open': return { kind, url: '' }
    case 'observe': return { kind, source: '' }
    case 'scroll': return { kind, source: '', direction: 'down' }
    case 'wait': return { kind, source: '', text: '' }
    default: return { kind, source: '', role: kind === 'type' ? 'textbox' : kind === 'select' ? 'combobox' : 'button', label: '' }
  }
}

function localTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

type Props = {
  item?: Workflow
  script?: WorkflowScript
  recording?: WorkflowRecording
  profiles: Profile[]
  busy: boolean
  error?: string
  onClose(): void
  onSave(command: WorkflowCommand): void
}
export function WorkflowEditor({ item, recording, script, profiles, busy, error, onClose, onSave }: Props) {
  const { say, kinds, repeats } = useWorkflowText()
  const [name, setName] = useState(item?.name ?? script?.name ?? '')
  const [profileId, setProfile] = useState(script ? '' : item?.profileId ?? recording?.profileId ?? profiles[0]?.id ?? '')
  const [steps, setSteps] = useState<WorkflowStep[]>(item?.steps ?? recording?.steps ?? script?.steps ?? [blank('open')])
  const [repeat, setRepeat] = useState<Schedule['repeat'] | ''>(item?.schedule?.repeat ?? '')
  const [time, setTime] = useState(() => localTime(new Date(item?.schedule?.nextAt ?? Date.now() + 3_600_000)))
  const [validation, setValidation] = useState('')
  function update(index: number, step: WorkflowStep) { setSteps(steps.map((old, i) => i === index ? step : old)) }
  function move(index: number, offset: number) {
    const copy = [...steps]
    const [entry] = copy.splice(index, 1)
    copy.splice(index + offset, 0, entry)
    setSteps(copy)
  }

  function save() {
    setValidation('')
    if (!name.trim() || !profiles.some(p => p.id === profileId))
      return setValidation(say('请填写名称并选择可用的 m159 配置。', 'Enter a name and select an available m159 profile.'))
    for (const [i, step] of steps.entries()) {
      const fail = say('请检查第 ' + (i + 1) + ' 步。', 'Check step ' + (i + 1) + '. ')
      if (step.kind === 'open') {
        const url = URL.parse(step.url)
        if (!url || !/^https?:\/\//i.test(step.url) || url.username || url.password || /[?#\\\s]/.test(step.url))
          return setValidation(fail + say('仅支持不含凭据、查询参数或片段的 HTTP(S) 网址。', 'Use HTTP(S) without credentials, a query or a fragment.'))
      } else if (step.source && URL.parse(step.source)?.origin !== step.source) {
        return setValidation(fail + say('网站来源只包含协议、域名和端口。', 'Enter just the scheme, host and port.'))
      } else if ((step.kind === 'wait' && !step.text.trim()) || ('role' in step && (!step.label.trim() || !/^[a-z][\w-]{0,60}$/.test(step.role)))) {
        return setValidation(fail + say('请补全目标信息。', 'Complete the target fields.'))
      }
    }
    const nextAt = new Date(time).getTime()
    if (repeat && (!Number.isFinite(nextAt) || (nextAt <= Date.now() && nextAt !== item?.schedule?.nextAt)))
      return setValidation(say('请选择将来的时间。', 'Choose a future start time.'))
    onSave({
      action: 'save', definition: { name, profileId, steps, schedule: repeat ? { repeat, nextAt } : null },
      ...(recording && { recording: identity(recording) }), ...(item && { previous: identity(item) }),
    })
  }
  const field = 'flex min-w-0 flex-col gap-1.5 text-sm font-medium'
  const temporary = say('填写内容和选项在每次运行前输入，不随工作流保存。', 'Enter field values and options at run time. They are never saved.')
  return <Page title={script ? say('预览导入', 'Preview import') : item ? say('编辑工作流', 'Edit workflow') : recording ? say('保存为工作流', 'Save as workflow') : say('新建工作流', 'New workflow')}
    description={say('步骤明文保存在本机。请勿填写密钥或私人网址。', 'Steps are stored as local plain text. Keep credentials and private URLs out.')}
    actions={<>
      <Button variant="outline" disabled={busy} onClick={onClose}>{say('取消', 'Cancel')}</Button>
      <Button disabled={busy} onClick={save}><Save />{say('保存工作流', 'Save workflow')}</Button>
    </>} meta={(validation || error) && <p role="alert" className="text-destructive text-sm">{validation || error}</p>}>
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      {script && <p className="bg-muted rounded-lg border p-3 text-sm">
        {say('请检查脚本中的网址和动作，再选择本机配置。保存会新建工作流，不会运行脚本。', 'Check the URLs and actions, then choose a local profile. Saving creates a new workflow without running it.')}
      </p>}
      {recording && <div className="rounded-lg border p-3 text-sm">
        {say('这是对话中的操作草稿。已省略敏感信息和网址路径，请逐步核对并补全空项。', 'Review recorded actions. Fill in omitted fields and URL paths.')}
        {recording.overflow && <p className="text-destructive">{say('只保留了前 40 步，后续步骤未录入。', 'Only the first 40 steps were captured.')}</p>}
      </div>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={field}>{say('工作流名称', 'Workflow name')}
          <Input autoFocus maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder={say('例如：查询订单状态', 'Check order status')} />
        </label>
        <label className={field}>{say('浏览器配置', 'Browser profile')}
          <NativeSelect value={profileId} className="w-full" onChange={e => setProfile(e.target.value)}>
            {!profiles.some(p => p.id === profileId) && <Option value={profileId}>{say('选择 m159 配置', 'Choose an m159 profile')}</Option>}
            {profiles.map(p => <Option key={p.id} value={p.id}>{p.name}</Option>)}
          </NativeSelect>
        </label>
        {!profiles.length && <Link to="/fingerprints" className="text-primary text-sm sm:col-span-2">{say('先在配置管理中创建 m159 配置', 'Create an m159 profile first')}</Link>}
      </div>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-medium">{say('步骤', 'Steps')} · {steps.length}/40</h2>
          <span className="text-muted-foreground text-xs">{say('回放时按角色和完整名称定位唯一元素。', 'Replay matches one element by role and exact accessible name.')}</span>
        </div>
        {steps.map((step, i) => <section key={i} data-testid="workflow-step" className="bg-card space-y-3 rounded-xl border p-3">
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground w-5 text-center text-sm tabular-nums">{i + 1}</span>
            <NativeSelect value={step.kind} aria-label={say('动作', 'Action')} onChange={e => update(i, blank(e.target.value as Kind))}>
              {Object.entries(kinds).map(([value, title]) => <Option key={value} value={value}>{title}</Option>)}
            </NativeSelect>
            <div className="ml-auto flex gap-1">
              <Button variant="ghost" size="icon-sm" aria-label={say('上移', 'Move up')} disabled={!i} onClick={() => move(i, -1)}><ArrowUp /></Button>
              <Button variant="ghost" size="icon-sm" aria-label={say('下移', 'Move down')} disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
              <Button variant="ghost" size="icon-sm" aria-label={say('移除步骤', 'Remove step')} disabled={steps.length === 1} onClick={() => setSteps(steps.filter((_, index) => index !== i))}><Trash2 /></Button>
            </div>
          </div>
          {step.kind === 'open' ? <Input value={step.url} aria-label={say('目标网址', 'Destination URL')} maxLength={2048} placeholder="https://example.org/orders" onChange={e => update(i, { ...step, url: e.target.value })} />
            : <Input value={step.source} aria-label={say('限定网站', 'Required origin')} placeholder={say('限定网站（可选），例如 https://example.org', 'Optional site restriction, e.g. https://example.org')} maxLength={320} onChange={e => update(i, { ...step, source: e.target.value })} />}
          {'role' in step && <div className="grid grid-cols-[minmax(7rem,1fr)_2fr] gap-2">
            <Input aria-label={say('角色', 'Role')} maxLength={61} placeholder="button" value={step.role} onChange={e => update(i, { ...step, role: e.target.value })} />
            <Input aria-label={say('元素名称', 'Accessible name')} maxLength={200} placeholder={say('完整元素名称', 'Exact accessible name')} value={step.label} onChange={e => update(i, { ...step, label: e.target.value })} />
          </div>}
          {step.kind === 'wait' && <Input aria-label={say('等待文字', 'Wait for text')} placeholder={say('等待出现的文字，最长 10 秒', 'Visible text, up to 10 seconds')} maxLength={200} value={step.text} onChange={e => update(i, { ...step, text: e.target.value })} />}
          {step.kind === 'scroll' && <NativeSelect value={step.direction} aria-label={say('滚动方向', 'Direction')} onChange={e => update(i, { ...step, direction: e.target.value === 'up' ? 'up' : 'down' })}>
            <Option value="down">{say('向下一页', 'Page down')}</Option><Option value="up">{say('向上一页', 'Page up')}</Option>
          </NativeSelect>}
          {(step.kind === 'type' || step.kind === 'select') && <p className="text-muted-foreground text-xs">{temporary}</p>}
        </section>)}
        <Button variant="outline" disabled={steps.length >= 40} onClick={() => setSteps([...steps, blank('click')])}><Plus />{say('添加步骤', 'Add step')}</Button>
      </section>
      <section className="space-y-2 rounded-xl border p-4">
        <h2 className="font-medium">{say('定时任务', 'Schedule')}</h2>
        <div className="flex flex-wrap gap-2">
          <NativeSelect value={repeat} aria-label={say('重复周期', 'Repeat')} onChange={e => setRepeat(e.target.value as typeof repeat)}>
            <Option value="">{say('仅手动', 'Manual only')}</Option>
            {Object.entries(repeats).map(([value, text]) => <Option key={value} value={value}>{text}</Option>)}
          </NativeSelect>
          {repeat && <Input className="w-fit" type="datetime-local" aria-label={say('开始时间', 'Start time')} value={time} onChange={e => setTime(e.target.value)} />}
        </div>
        <p className="text-muted-foreground text-xs">{say('使用本机时间，按固定间隔提醒。到期需在桌面端确认，错过多次只提醒一次。', 'Uses local time and fixed intervals. Confirm in the desktop app. Missed intervals are combined.')}</p>
      </section>
    </div>
  </Page>
}
