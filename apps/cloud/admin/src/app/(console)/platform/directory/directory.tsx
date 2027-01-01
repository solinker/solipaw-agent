'use client'

import { useState } from 'react'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@solipaw/ui/components/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@solipaw/ui/components/table'
import { CatalogFeedback, CatalogPagination, useCatalog } from '@/components/catalog-ui'
import { DialogActions, DialogBody, EditDialog, Facts, PageHeader } from '@/components/ops-ui'
import { idOf, type Doc, type PageResult } from '@/lib/ops'
import { BrowserLicense } from './browser-license'
import { FingerprintQuotas } from './fingerprint-quotas'
import { directoryPath, indexes, show, type DirectoryIndex, type Search } from './records'

const empty = { text: '', owner: '' }

export function Directory() {
  const [index, setIndex] = useState<DirectoryIndex>(indexes[0])
  const [page, setPage] = useState(1)
  const [draft, setDraft] = useState(empty)
  const [search, setSearch] = useState(empty)
  const [selected, setSelected] = useState<Doc | null>(null)
  const list = useCatalog<PageResult<Doc>>(directoryPath(index, search, page))
  const [license, setLicense] = useState<number | null>(null)
  const [quota, setQuota] = useState<{ ownerId: number | null } | null>(null)
  const { data } = list
  const filtered = search.text || search.owner

  function apply(values: Search) {
    if (page === 1 && search.text === values.text && search.owner === values.owner) list.reload()
    setDraft(values)
    setSearch(values)
    setPage(1)
  }

  const toolbar = <form role="search" className="flex flex-wrap items-center gap-2" onSubmit={event => {
    event.preventDefault()
    apply({ text: draft.text.trim(), owner: draft.owner })
  }}>
    <NativeSelect aria-label="集合" value={index.path} onChange={event => {
      const next = indexes.find(item => item.path === event.target.value)
      if (next) { setIndex(next); apply(empty) }
    }}>
      {indexes.map(item => <NativeSelectOption key={item.path} value={item.path}>{item.label}</NativeSelectOption>)}
    </NativeSelect>
    <Input type="search" aria-label="搜索记录" maxLength={200} className="w-auto min-w-44"
      value={draft.text} onChange={event => setDraft({ ...draft, text: event.target.value })}
      placeholder={index.path === 'users' ? '邮箱、显示名称或 ID' : '设备名称或 ID'} />
    {index.path !== 'users' && <Input type="number" min={1} max={2147483647} step={1} inputMode="numeric" value={draft.owner}
      aria-label="筛选所有者 ID" placeholder="所有者 ID" className="min-w-28 basis-36" onChange={event => setDraft({ ...draft, owner: event.target.value })} />}
    <Button type="submit" variant="outline">查询</Button>
    {(filtered || draft.text || draft.owner) && <Button type="button" variant="ghost" onClick={() => apply(empty)}>重置</Button>}
  </form>

  return <div className="space-y-5">
    <PageHeader title="账号与设备" description="查看产品账号、绑定设备和指纹配置配额。"
      actions={<Button type="button" variant="outline" onClick={() => setQuota({ ownerId: null })}>平台配额</Button>} />
    {toolbar}
    <div className="overflow-hidden rounded-lg border">
      <CatalogFeedback {...list} />
      {data && <>
        <Table aria-label={index.label + '列表'}>
          <TableHeader><TableRow><TableHead>{index.label} / 记录 ID</TableHead>
            {index.fields.slice(1).map(([name, label]) => <TableHead key={name}>{label}</TableHead>)}
            <TableHead>最后更新</TableHead><TableHead className="text-right">操作</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {data.docs.map(doc => <TableRow key={doc.id}>
              <TableCell className="max-w-72 break-all whitespace-normal">
                <p className="font-medium">{show(doc, index.fields[0][0])}</p>
                <p className="font-mono text-xs text-muted-foreground">{doc.id}</p>
              </TableCell>
              {index.fields.slice(1).map(([name, label]) => <TableCell className="max-w-48 break-all whitespace-normal tabular-nums" key={name}
                data-label={label}>{show(doc, name)}</TableCell>)}
              <TableCell data-label="最后更新" className="text-muted-foreground tabular-nums">{show(doc, 'updatedAt')}</TableCell>
              <TableCell className="text-right"><Button variant="outline" size="sm" aria-label={'查看记录 ' + doc.id} onClick={() => setSelected(doc)}>查看</Button></TableCell>
            </TableRow>)}
            {!data.docs.length && <TableRow><TableCell className="h-24 text-center text-muted-foreground" colSpan={index.fields.length + 2}>
              {filtered ? '没有匹配的记录，请调整筛选条件。' : '暂无记录'}</TableCell></TableRow>}
          </TableBody>
        </Table>
        <CatalogPagination data={data} onPageChange={setPage} />
      </>}
    </div>
    <EditDialog open={!!selected} onOpenChange={open => { if (!open) setSelected(null) }} title={index.label} size="md" description="只读记录 · 北京时间">
      {selected && <>
        <DialogBody>
          <Facts columns={2} rows={[['记录 ID', <span key="id" className="font-mono">{selected.id}</span>],
            ...index.fields.map(([key, label]): [string, string] => [label, show(selected, key)]), ['最后更新', show(selected, 'updatedAt')]]} />
        </DialogBody>
        <DialogActions>
          {index.path === 'users' && <Button type="button" variant="outline" onClick={() => {
            setLicense(idOf(selected.id))
            setSelected(null)
          }}>并发授权</Button>}
          {index.path === 'users' && <Button type="button" variant="outline" onClick={() => {
            const ownerId = idOf(selected.id)
            setSelected(null)
            if (ownerId !== null) setQuota({ ownerId })
          }}>配置配额</Button>}
          <Button type="button" onClick={() => setSelected(null)}>关闭</Button>
        </DialogActions>
      </>}
    </EditDialog>
    {license !== null && <BrowserLicense ownerId={license} onClose={() => setLicense(null)} />}
    {quota && <FingerprintQuotas ownerId={quota.ownerId} onClose={() => setQuota(null)}
      onSaved={() => { setQuota(null); list.reload() }} />}
  </div>
}
