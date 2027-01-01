import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalendarClock, Download, Upload, ListChecks, Pencil, Play, Plus, RefreshCw, Trash2 } from 'lucide-react'
import type { Workflow, WorkflowCatalog, WorkflowCommand, WorkflowRecording, WorkflowScript } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@solipaw/ui/components/alert-dialog'
import { Page, Placeholder, QueryView } from '@/components/page-layout'
import { StatusPill } from '@/features/_components/workbench-ui'
import { useCore, useCoreQuery } from '@/providers/desktop-provider'
import { WorkflowEditor } from './editor'
import { WorkflowRunner } from './run'
import { identity, useWorkflowText } from './labels'

type View = { kind: 'edit'; item?: Workflow; recording?: WorkflowRecording; script?: WorkflowScript } | { kind: 'run'; item: Workflow; profile: string }
type Props = { data: WorkflowCatalog; replace(value: WorkflowCatalog): void; refresh(): void }

function Workspace({ data, replace, refresh }: Props) {
  const { say, format, resultText, summary, repeats } = useWorkflowText()
  const { client } = useCore()
  const [params, setParams] = useSearchParams()
  const thread = params.get('thread')
  const requested = data.recordings.find(r => r.id === thread)
  const file = useRef<HTMLInputElement>(null)
  const [download, setDownload] = useState<Workflow>()
  const [mode, setMode] = useState<View>()
  const [remove, setRemove] = useState<Extract<WorkflowCommand, { action: 'discard' | 'delete' }>>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now)
  const options = useCoreQuery(core => core.workspace.fingerprints.options())
  const profiles = options.data?.filter(profile => profile.kernel === 'm159') ?? []
  const profile = (id: string) => profiles.find(p => p.id === id)?.name
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10_000)
    return () => window.clearInterval(timer)
  }, [])

  function back() {
    setError('')
    setMode(undefined)
    if (thread) setParams({}, { replace: true })
  }
  async function preview(file: File) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (file.size > 524_288) throw new Error('Size')
      const json = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      const script = await client.workflows.preview({ scope: data.scope, json })
      setMode({ kind: 'edit', script })
    } catch {
      setError(say('仅支持不超过 512 KB 的 SoliPaw v1 工作流脚本。', 'Use a SoliPaw v1 workflow JSON file up to 512 KB.'))
    } finally { setBusy(false) }
  }
  async function exportScript(item: Workflow) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const script = await client.workflows.exportScript({ scope: data.scope, ...identity(item) })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([JSON.stringify(script, null, 2)], { type: 'application/json' }))
      link.download = 'solipaw-workflow.json'
      try { link.click() } finally { URL.revokeObjectURL(link.href) }
    } catch {
      setError(say('无法导出脚本，请刷新后重试。', 'Unable to export. Refresh before retrying.'))
    } finally { setBusy(false) }
  }
  async function apply(command: WorkflowCommand) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      replace(await client.workflows.change({ scope: data.scope, command }))
      back()
    } catch {
      setError(say('未保存。请核对输入，或返回列表刷新后再试。', 'No changes saved. Check your input or refresh the list.'))
    } finally { setBusy(false) }
  }
  if (mode?.kind === 'run') return <WorkflowRunner scope={data.scope} item={mode.item} profile={mode.profile} onClose={() => { back(); refresh() }} />
  if (mode?.kind === 'edit' || requested) return <WorkflowEditor key={mode?.item?.id ?? mode?.recording?.id ?? thread ?? 'new'}
    profiles={profiles} busy={busy} error={error} onClose={back} onSave={apply} item={mode?.item} script={mode?.script} recording={mode?.recording ?? requested} />

  const due = (item: Workflow) => !!item.schedule && item.schedule.nextAt <= now
  const items = [...data.items].sort((a, b) => Number(due(b)) - Number(due(a)))
  const create = <Button disabled={busy} onClick={() => setMode({ kind: 'edit' })}><Plus />{say('新建工作流', 'New workflow')}</Button>
  return <Page title={say('工作流', 'Workflows')} titleMeta={<StatusPill>{data.items.length}</StatusPill>}
    description={say('将对话动作保存为本机步骤。定时任务到期后需手动确认。', 'Save actions from chat. Scheduled runs wait for your approval.')}
    actions={<>
      <Button variant="outline" size="icon" aria-label={say('刷新', 'Refresh')} disabled={busy} onClick={() => { back(); refresh(); options.refresh() }}><RefreshCw /></Button>
      <Button variant="outline" disabled={busy} onClick={() => file.current?.click()}><Upload />{say('导入脚本', 'Import script')}</Button>
      <input hidden ref={file} type="file" accept=".json,application/json" onChange={e => {
        const selected = e.target.files?.[0]
        e.target.value = ''
        if (selected) void preview(selected)
      }} />
      {create}
    </>}>
    {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
    {thread && !requested && <p role="status" className="text-muted-foreground text-sm">{say('此对话没有可保存的动作。录制草稿会在 30 分钟后过期。', 'No actions available for this chat. Recordings expire after 30 minutes.')}</p>}
    {options.status === 'error' && <p role="alert" className="text-destructive text-sm">{say('无法加载配置，请刷新。', 'Unable to load profiles. Refresh to retry.')}</p>}
    {!!data.recordings.length && <section className="space-y-2">
      <h2 className="text-sm font-medium">{say('对话录制', 'Chat recordings')}</h2>
      <p className="text-muted-foreground text-xs">{say('每条草稿最多 40 步，仅在内存中保留 30 分钟。', 'Up to 40 steps per draft, kept in memory for 30 minutes.')}</p>
      {data.recordings.map(item => <div className="flex flex-wrap items-center gap-2 rounded-xl border p-3" key={item.id}>
        <div className="mr-auto min-w-0">
          <p className="truncate text-sm font-medium">{profile(item.profileId)} · {item.steps.length} {say('步', 'steps')}</p>
          <p className="text-muted-foreground truncate text-xs">{format(item.updatedAt)} · {summary(item.steps[0])}</p>
        </div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setMode({ kind: 'edit', recording: item })}>{say('检查并保存', 'Review and save')}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemove({ action: 'discard', ...identity(item) })}>{say('丢弃', 'Discard')}</Button>
      </div>)}
    </section>}
    {!items.length ? <Placeholder title={say('还没有保存的工作流', 'No saved workflows')}
      icon={<ListChecks />} description={say('在对话中使用 m159 配置完成浏览器操作，或直接在这里编排步骤。', 'Complete browser actions in a chat or build a workflow here.')} />
      : <section className="divide-y rounded-xl border">
        {items.map(item => {
          const current = profile(item.profileId)
          const running = item.last?.status === 'running'
          return <article key={item.id} className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <div className="mr-auto min-w-0 flex-1 basis-64 space-y-1.5">
              <h2 className="font-medium break-words">{item.name}</h2>
              <p className="text-muted-foreground truncate text-xs">{current ?? say('配置不可用', 'Profile unavailable')} · {item.steps.length} {say('步', 'steps')}</p>
              {item.schedule && <p className={'flex items-center gap-1.5 text-xs ' + (due(item) ? 'text-primary' : 'text-muted-foreground')}>
                <CalendarClock className="size-3.5" />{due(item) && say('待确认 · ', 'Due · ')}{repeats[item.schedule.repeat]} · {format(item.schedule.nextAt)}
              </p>}
              {item.last && <p className="text-muted-foreground text-xs">{format(item.last.startedAt)} · {resultText(item.last)}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {item.schedule && due(item) && <Button size="sm" variant="ghost" disabled={busy || running} onClick={() =>
                void apply({ action: 'skip', ...identity(item), occurrence: item.schedule!.nextAt })}>{say('跳过本次', 'Skip occurrence')}</Button>}
              <Button variant="outline" size="sm" disabled={busy || running || !current} onClick={() => current && setMode({ kind: 'run', item, profile: current })}>
                <Play />{say('运行', 'Run')}
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label={say('编辑工作流', 'Edit workflow')} disabled={busy || running} onClick={() => setMode({ kind: 'edit', item })}><Pencil /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={say('导出脚本', 'Export script')} disabled={busy || running} onClick={() => setDownload(item)}><Download /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={say('删除工作流', 'Delete workflow')} disabled={busy || running} onClick={() => setRemove({ action: 'delete', ...identity(item) })}><Trash2 /></Button>
            </div>
          </article>
        })}
      </section>}
    <AlertDialog open={!!download} onOpenChange={open => { if (!open) setDownload(undefined) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{say('导出 JSON 脚本？', 'Export JSON script?')}</AlertDialogTitle>
          <AlertDialogDescription>{say('仅导出名称和步骤，包括网址和元素名称。分享前请核对隐私信息。', 'Exports the name and steps, including URLs and labels. Check for private details before sharing.')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{say('取消', 'Cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => { if (download) void exportScript(download); setDownload(undefined) }}>{say('确认导出', 'Confirm export')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <AlertDialog open={!!remove} onOpenChange={open => { if (!open) setRemove(undefined) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{remove?.action === 'delete' ? say('删除工作流？', 'Delete workflow?') : say('丢弃录制？', 'Discard recording?')}</AlertDialogTitle>
          <AlertDialogDescription>{say('操作后无法恢复。浏览器配置和对话会保留。', 'This cannot be undone. Browser profiles and chats are kept.')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{say('取消', 'Cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => { if (remove) void apply(remove); setRemove(undefined) }}>{say('确认删除', 'Confirm deletion')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </Page>
}

export function WorkflowsPanel() {
  const query = useCoreQuery(core => core.workflows.list())
  return <QueryView query={query}>{data =>
    <Workspace key={data.scope} data={data} replace={next => query.mutate(() => next)} refresh={query.refresh} />
  }</QueryView>
}
