'use client'

import { useState, type ChangeEvent } from 'react'
import { Rocket, Settings2 } from 'lucide-react'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Card, CardContent, CardHeader, CardTitle } from '@solipaw/ui/components/card'
import { Input } from '@solipaw/ui/components/input'
import { Progress } from '@solipaw/ui/components/progress'
import { CatalogFeedback, CatalogPagination, FormDialog, Labeled, errorMessage, formText, useCatalog } from '@/components/catalog-ui'
import { ConfirmDialog, FormSection, Notice, PageHeader } from '@/components/ops-ui'
import { ops, type PageResult } from '@/lib/ops'

const endpoint = 'globals/desktop-rollout?depth=1'
type Device = { id: string; name: string; appVersion?: string; platform?: string }
type Rollout = { stableVersion?: string | null; candidateVersion?: string | null; minimumVersion?: string | null;
  percent?: number; earlyDevices?: (string | Device)[] | null }

export default function ReleasesPage() {
  const { data, loading, error, reload } = useCatalog<Rollout>(endpoint)
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState<'promote' | 'pause' | null>(null)
  const [busy, setBusy] = useState(false)
  const [commandError, setCommandError] = useState('')
  const [message, setMessage] = useState('')
  const percent = data?.percent ?? 0

  async function runCommand() {
    if (!data || !confirm || busy) return
    setBusy(true)
    setCommandError('')
    setMessage('')
    const promoting = confirm === 'promote'
    try {
      // Narrow writes avoid overwriting the minimum version or priority list.
      const current = await ops<Rollout>(endpoint)
      if (current.candidateVersion !== data.candidateVersion || current.stableVersion !== data.stableVersion ||
        current.percent !== data.percent) {
        reload()
        throw new Error('发布配置刚刚被更改。请核对最新状态。')
      }
      await ops(endpoint, { method: 'POST', body: promoting ?
        { stableVersion: data.candidateVersion, candidateVersion: null, percent: 0 } : { percent: 0 } })
      setMessage(promoting ? '灰度版本已提升为稳定版本。' : '已暂停普通灰度分组。')
      reload()
    } catch (cause) { setCommandError(errorMessage(cause)) }
    finally { setBusy(false); setConfirm(null) }
  }

  return <div className="space-y-5">
    <PageHeader title="桌面灰度发布" description="仅控制客户端自动更新。官网始终提供 GitHub 最新正式版。"
      actions={<Button type="button" disabled={!data} onClick={() => setEditing(true)}><Settings2 aria-hidden /> 编辑发布配置</Button>} />
    <Notice error>{commandError}</Notice><Notice>{message}</Notice>
    <CatalogFeedback loading={loading} error={error} reload={reload} />
    {data && <>
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ['稳定版本', data.stableVersion ?? 'GitHub 最新正式版'],
          ['灰度版本', data.candidateVersion ?? '暂无'],
          ['最低可用版本', data.minimumVersion ?? '不限制'],
        ].map(([label, version]) => <Card key={label}>
          <CardHeader><CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle></CardHeader>
          <CardContent><span className="text-2xl font-semibold tabular-nums">{version}</span></CardContent>
        </Card>)}
      </div>
      <Card><CardHeader><CardTitle>灰度覆盖</CardTitle></CardHeader><CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2"><Badge variant={data.candidateVersion && percent > 0 ? 'default' : 'secondary'}>
          {data.candidateVersion ? percent ? '灰度中' : '普通分组已暂停' : '没有候选版本'}</Badge>
          <span className="text-sm text-muted-foreground">{percent}% 普通分组 · {data.earlyDevices?.length ?? 0} 台优先设备</span></div>
        <Progress aria-label="按分组灰度比例" value={percent} />
        <p className="text-sm text-muted-foreground">候选版本存在时，优先设备可独立于灰度比例收到更新。已更新的设备不会降级。</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={!data.candidateVersion || percent === 0 || busy} onClick={() => setConfirm('pause')}>暂停普通灰度</Button>
          <Button type="button" variant="outline" disabled={!data.candidateVersion || busy} onClick={() => setConfirm('promote')}><Rocket aria-hidden /> 提升为稳定版本</Button>
        </div>
      </CardContent></Card>
    </>}
    {confirm && <ConfirmDialog title={confirm === 'promote' ? '全量发布 v' + data?.candidateVersion + '？' : '暂停普通灰度？'}
      description={confirm === 'promote' ? '客户端将按新稳定版检查更新。GitHub 上的公开下载保持不变。' :
        '灰度比例将归零。优先设备仍可收到候选版本，已安装设备不会降级。'}
      confirmLabel={confirm === 'promote' ? '发布稳定版本' : '暂停普通灰度'} open busy={busy}
      onOpenChange={open => { if (!open) setConfirm(null) }} onConfirm={() => void runCommand()} />}
    {editing && data && <ReleaseEditor value={data} onClose={() => setEditing(false)}
      onSaved={() => { setMessage('桌面发布配置已保存。'); setCommandError(''); reload() }} />}
  </div>
}

function ReleaseEditor({ value, onClose, onSaved }: { value: Rollout; onClose: () => void; onSaved: () => void }) {
  const [devices, setDevices] = useState<Device[]>(() => (value.earlyDevices ?? []).map(device => typeof device === 'string' ? { id: device, name: device } : device))
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const query = new URLSearchParams({ depth: '0', limit: '6', sort: '-lastSeenAt', page: String(page),
    'select[name]': 'true', 'select[appVersion]': 'true', 'select[platform]': 'true' })
  if (search) query.set('where[name][contains]', search)
  const list = useCatalog<PageResult<Device>>('devices?' + query)

  function setQuery(event: ChangeEvent<HTMLInputElement>) {
    event.stopPropagation()
    setSearch(event.currentTarget.value)
    setPage(1)
  }

  async function save(form: FormData) {
    const body: Record<string, string | number | string[] | null> = {}
    for (const key of ['stableVersion', 'candidateVersion', 'minimumVersion'] as const) {
      const next = formText(form, key) || null
      if (next !== (value[key] || null)) body[key] = next
    }
    const percent = Number(formText(form, 'percent'))
    if (percent !== (value.percent ?? 0)) body.percent = percent
    const ids = devices.map(device => device.id)
    const previousIds = (value.earlyDevices ?? []).map(device => typeof device === 'string' ? device : device.id)
    if (ids.length !== previousIds.length || ids.some(id => !previousIds.includes(id))) body.earlyDevices = ids
    if (!Object.keys(body).length) return
    await ops(endpoint, { method: 'POST', body })
    onSaved()
  }

  return <FormDialog title="编辑发布配置" description="稳定版本留空时跟随 GitHub 最新正式版。设置灰度或最低版本时需固定稳定版本。提高最低可用版本会阻止旧客户端进入工作台。"
    confirmLabel="保存发布配置" beforeSave={{ title: '更新发布配置？', description: '更改会影响后续的客户端更新检查。请核对版本、比例和最低可用版本。' }}
    dirtyInputs={JSON.stringify(devices.map(device => device.id))} onSave={save} onClose={onClose} size="lg">
    <FormSection title="版本与比例" columns={4}>
      {[
        ['stableVersion', '稳定版本'],
        ['candidateVersion', '灰度版本'],
        ['minimumVersion', '最低可用版本'],
      ].map(([key, label]) => <Labeled key={key} label={label} htmlFor={'release-' + key}>
        <Input id={'release-' + key} name={key} placeholder="1.2.3" defaultValue={value[key as keyof Rollout] as string | null ?? ''}
          pattern="[0-9]+\.[0-9]+\.[0-9]+" maxLength={50} />
      </Labeled>)}
      <Labeled label="灰度比例（%）" htmlFor="release-percent"><Input id="release-percent" type="number" step={1} min={0} max={100}
        required name="percent" defaultValue={value.percent ?? 0} /></Labeled>
    </FormSection>
    <FormSection title="优先设备" description="候选版本存在时，优先设备可独立于灰度比例收到更新。" columns={2}>
      <div className="min-w-0 space-y-2">
        <p className="text-sm font-medium">已选 {devices.length} 台</p>
        <div className="flex flex-wrap gap-2">
          {devices.length ? devices.map(device => <Button key={device.id} type="button" size="sm" variant="secondary"
            onClick={() => setDevices(current => current.filter(item => item.id !== device.id))}
            aria-label={'移除优先设备 ' + device.name}>{device.name} ×</Button>) : <p className="text-sm text-muted-foreground">尚未设置优先设备</p>}
        </div>
      </div>
      <div className="min-w-0 space-y-3">
        <Labeled htmlFor="release-device-search" label="搜索设备名称">
          <Input id="release-device-search" type="search" value={search} onChange={setQuery} />
        </Labeled>
        <div className="overflow-hidden rounded-lg border">
          <CatalogFeedback loading={list.loading} error={list.error} reload={list.reload} />
          {list.data && <>
            {list.data.docs.length ? <ul className="divide-y">{list.data.docs.map(device => {
              const selected = devices.some(item => item.id === device.id)
              return <li key={device.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0"><span className="block truncate text-sm font-medium">{device.name}</span>
                  <span className="text-xs text-muted-foreground">{device.platform ?? '—'} · {device.appVersion ?? '—'}</span></div>
                <Button type="button" variant="outline" size="sm" disabled={selected} onClick={() => setDevices(current => [...current, device])}
                  aria-label={'添加优先设备 ' + device.name}>{selected ? '已添加' : '添加'}</Button>
              </li>
            })}</ul> : <p className="p-4 text-sm text-muted-foreground">没有符合条件的设备</p>}
            <CatalogPagination data={list.data} onPageChange={setPage} />
          </>}
        </div>
      </div>
    </FormSection>
  </FormDialog>
}
