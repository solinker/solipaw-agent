'use client'

import { useState } from 'react'
import { Plus, RefreshCw, Search, Upload } from 'lucide-react'
import { protocolNames, type AiCatalogAdmin, type AiModel, type AiProvider } from '@solipaw/contracts/ai-catalog'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@solipaw/ui/components/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@solipaw/ui/components/table'
import { Tabs, TabsList, TabsTrigger } from '@solipaw/ui/components/tabs'
import { CatalogFeedback, FormDialog, Labeled, formText, useCatalog } from '@/components/catalog-ui'
import { Notice, PageHeader } from '@/components/ops-ui'
import { ops } from '@/lib/ops'
import { capabilities, ModelEditor, ProviderEditor, type Save } from './editors'

const path = 'admin/ai-catalog'
type Editor =
  | { type: 'provider'; provider?: AiProvider }
  | { type: 'model'; provider: AiProvider; model?: AiModel }
  | { type: 'delete'; provider: AiProvider; model?: AiModel }
  | { type: 'release'; revision?: number }

function Headings({ names }: { names: string[] }) {
  return <TableHeader><TableRow>{names.map(name => <TableHead key={name} className="px-4 last:text-right">{name}</TableHead>)}</TableRow></TableHeader>
}

export default function CatalogPage() {
  const { data, loading, error, reload } = useCatalog<AiCatalogAdmin>(path)
  const [section, setSection] = useState('providers')
  const [filter, setFilter] = useState('')
  const [owner, setOwner] = useState('')
  const [editor, setEditor] = useState<Editor>()
  const [notice, setNotice] = useState('')
  const close = () => setEditor(undefined)
  const save: Save = async action => {
    await ops(path, { method: 'POST', body: { ...action, token: data!.token } })
    setNotice(action.action === 'publish' ? '目录已发布。客户端可立即手动刷新。'
      : action.action === 'rollback' ? '已将历史版本重新发布，当前草稿仍然保留。'
      : '草稿已保存。发布后，客户端才会获取变更。')
    if (action.action === 'deleteProvider' && action.id === owner) setOwner('')
    setFilter('')
    reload()
  }
  const providers = data?.providers ?? []
  const current = data?.releases[0]
  const models = section === 'models'
  const history = section === 'history'
  const match = (text: string) => text.toLowerCase().includes(filter.trim().toLowerCase())
  const rows = providers.filter(p => match([p.name, p.nameEn, p.id, p.keywords, p.baseURL].join(' ')))
  const modelRows = providers.filter(p => !owner || p.id === owner)
    .flatMap(provider => provider.models.filter(m => match([m.id, m.name, provider.name].join(' '))).map(model => ({ provider, model })))
  const selected = providers.find(p => p.id === owner)
  const count = providers.reduce((sum, p) => sum + (p.enabled ? p.models.filter(m => m.enabled).length : 0), 0)
  const summary = providers.filter(p => p.enabled).length + ' 家服务商、' + count + ' 个模型'
  const actions = (provider: AiProvider, model?: AiModel) => (
    <div className="flex justify-end gap-1">
      {!model && <Button variant="ghost" size="sm" onClick={() => {
        setOwner(provider.id); setSection('models'); setFilter('')
      }}>管理模型</Button>}
      <Button size="sm" variant="outline" onClick={() => setEditor(model ? { type: 'model', provider, model } : { type: 'provider', provider })}>编辑</Button>
      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setEditor({ type: 'delete', provider, model })}>删除</Button>
    </div>
  )
  return <>
    <PageHeader title="模型管理" description="维护桌面端的公共预设。目录发布不会修改用户保存的连接、密钥和默认模型。"
      actions={<>
        <Button variant="outline" disabled={loading} onClick={() => { setNotice(''); reload() }}><RefreshCw />刷新</Button>
        <Button disabled={!data?.dirty} onClick={() => setEditor({ type: 'release' })}><Upload />发布目录</Button>
      </>} />
    <Notice>{notice}</Notice>
    <CatalogFeedback loading={loading} error={error} reload={reload} />
    {data && current && <>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm">
        <Badge variant="secondary">线上 v{current.revision}</Badge>
        <span>{current.providers} 家服务商 · {current.models} 个模型</span>
        <span className="text-muted-foreground">{new Date(current.createdAt).toLocaleString('zh-CN')}</span>
        <span className="ml-auto text-muted-foreground">{data.dirty ? '待发布 · ' + summary : '已上架内容与线上一致'}</span>
      </div>
      <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          <Tabs value={section} onValueChange={value => { setSection(value); setFilter(''); setOwner('') }}>
            <TabsList aria-label="目录管理">
              <TabsTrigger value="providers">服务商</TabsTrigger>
              <TabsTrigger value="models">模型目录</TabsTrigger>
              <TabsTrigger value="history">发布记录</TabsTrigger>
            </TabsList>
          </Tabs>
          {!history && <div className="flex flex-wrap items-center gap-2">
            {models && <NativeSelect aria-label="筛选服务商" value={owner} onChange={event => setOwner(event.target.value)} className="max-w-48">
              <NativeSelectOption value="">全部服务商</NativeSelectOption>
              {providers.map(p => <NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>)}
            </NativeSelect>}
            <div className="relative">
              <Search aria-hidden className="text-muted-foreground absolute top-2 left-2 size-4" />
              <Input type="search" className="w-52 pl-8" value={filter} aria-label="搜索目录" onChange={event => setFilter(event.target.value)}
                placeholder={models ? '搜索名称或模型 ID' : '搜索服务商或地址'} />
            </div>
            <Button variant="outline" disabled={models && !providers.length}
              onClick={() => setEditor(models ? { type: 'model', provider: selected ?? providers[0]! } : { type: 'provider' })}>
              <Plus />{models ? '新增模型' : '新增服务商'}
            </Button>
          </div>}
        </div>
        <Table className="[&_td]:px-4 [&_td]:py-3">
          {history ? <>
            <Headings names={['目录版本', '发布时间', '操作人', '服务商 / 模型', '发布说明', '操作']} />
            <TableBody>{data.releases.map(r => <TableRow key={r.revision}>
              <TableCell>v{r.revision} {r.revision === current.revision && <Badge variant="secondary">线上</Badge>}</TableCell>
              <TableCell>{new Date(r.createdAt).toLocaleString('zh-CN')}</TableCell>
              <TableCell>{r.adminId ? '管理员 #' + r.adminId : '系统'}</TableCell>
              <TableCell>{r.providers} / {r.models}</TableCell>
              <TableCell className="max-w-96 whitespace-normal wrap-anywhere">{r.rollbackFrom && '回滚至 v' + r.rollbackFrom + ' · '}{r.note}</TableCell>
              <TableCell className="text-right">{r.revision !== current.revision &&
                <Button size="sm" variant="outline" onClick={() => setEditor({ type: 'release', revision: r.revision })}>回滚到此版本</Button>}</TableCell>
            </TableRow>)}</TableBody>
          </> : models ? <>
            <Headings names={['名称 / 模型 ID', '服务商', '能力', '上下文 / 输出', '排序', '状态', '操作']} />
            <TableBody>{modelRows.map(({ provider: p, model: m }) => <TableRow key={p.id + '/' + m.id}>
              <TableCell className="max-w-80 truncate" title={m.id}>{m.name}{m.id !== m.name && <div className="text-muted-foreground truncate text-xs">{m.id}</div>}</TableCell>
              <TableCell>{p.name}</TableCell>
              <TableCell>{[...m.capabilities.map(key => capabilities[key]), ...(m.toolsUnsupported ? ['无工具调用'] : [])].join(' · ') || '—'}</TableCell>
              <TableCell>{m.contextWindow ?? '—'} / {m.maxOutput ?? '—'}</TableCell>
              <TableCell>{m.order}</TableCell>
              <TableCell>{!p.enabled ? '服务商下架' : !m.enabled ? '下架' : m.deprecated ? '已弃用' : m.recommended ? '推荐' : '上架'}</TableCell>
              <TableCell>{actions(p, m)}</TableCell>
            </TableRow>)}</TableBody>
          </> : <>
            <Headings names={['服务商', '分类', '接口地址', '模型', '排序', '状态', '操作']} />
            <TableBody>{rows.map(p => <TableRow key={p.id}>
              <TableCell><div className="flex items-center gap-2">
                {p.logo && <img alt="" src={p.logo} className="size-7 object-contain" />}
                <div className="max-w-52 truncate font-medium">{p.name}<div className="text-muted-foreground truncate text-xs">{p.id}</div></div>
                {p.popular && <Badge variant="secondary">常用</Badge>}
              </div></TableCell>
              <TableCell>{p.category}</TableCell>
              <TableCell title={p.baseURL} className="max-w-64 truncate">
                {protocolNames[p.protocol]}<div className="text-muted-foreground truncate text-xs">{p.baseURL}</div>
              </TableCell>
              <TableCell>{p.models.length}</TableCell><TableCell>{p.order}</TableCell>
              <TableCell><Badge variant={p.enabled ? 'secondary' : 'outline'}>{p.enabled ? '上架' : '下架'}</Badge></TableCell>
              <TableCell>{actions(p)}</TableCell>
            </TableRow>)}</TableBody>
          </>}
        </Table>
        {!history && !(models ? modelRows : rows).length &&
          <p className="text-muted-foreground py-10 text-center text-sm">暂无匹配记录</p>}
      </section>
      {editor?.type === 'provider' && <ProviderEditor provider={editor.provider} save={save} close={close} />}
      {editor?.type === 'model' && <ModelEditor provider={editor.provider} model={editor.model} providers={providers} save={save} close={close} />}
      {editor?.type === 'delete' && <FormDialog title={'从草稿删除“' + (editor.model ?? editor.provider).name + '”？'}
        description={editor.model ? '发布后目录将不再展示该模型。' : '此服务商下的所有模型将一起从草稿删除。已发布的历史版本仍会保留。'}
        size="sm" confirmLabel="删除草稿记录" onClose={close}
        onSave={() => save(editor.model ? { action: 'deleteModel', providerId: editor.provider.id, id: editor.model.id }
          : { action: 'deleteProvider', id: editor.provider.id })}><span>此操作不会移除用户已保存的配置。</span></FormDialog>}
      {editor?.type === 'release' && <FormDialog title={editor.revision ? '回滚到 v' + editor.revision + '？' : '发布目录？'}
        description={editor.revision ? '此版本将以 v' + (current.revision + 1) + ' 重新发布。保留当前草稿，下一次发布前请重新核对。'
          : '将发布 ' + summary + '。请确认接口地址和密钥申请链接均为可信地址。'}
        size="sm" confirmLabel={editor.revision ? '确认回滚' : '确认发布'} onClose={close}
        onSave={form => save(editor.revision ? { action: 'rollback', revision: editor.revision, note: formText(form, 'note') }
          : { action: 'publish', note: formText(form, 'note') })}>
        {!editor.revision && <ul className="divide-y rounded-lg border text-sm">
          {data.changes.map(change => <li key={change.id} className="space-y-1 px-3 py-2 wrap-anywhere">
            <div className="flex items-center gap-2">
              <Badge variant="secondary">{{ new: '新增', updated: '更新', removed: '下架' }[change.kind]}</Badge>
              {change.name}
            </div>
            <p className="text-muted-foreground text-xs">协议 · {change.previousProtocol && protocolNames[change.previousProtocol] + ' → '}{protocolNames[change.protocol]}</p>
            {change.previousURL && <p className="text-destructive text-xs">原地址 · {change.previousURL}</p>}
            <p className="text-muted-foreground text-xs">接口 · {change.baseURL}</p>
            {change.keyURL && <p className="text-muted-foreground text-xs">密钥申请 · {change.keyURL}</p>}
          </li>)}
        </ul>}
        <Labeled label="操作说明" htmlFor="note"><Input name="note" id="note" required maxLength={256} placeholder="简要说明变更原因" /></Labeled>
      </FormDialog>}
    </>}
  </>
}
