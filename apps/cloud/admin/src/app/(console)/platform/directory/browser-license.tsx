'use client'

import { useState } from 'react'
import { browserLicenseChange, type BrowserLicenseView } from '@solipaw/contracts'
import { Input } from '@solipaw/ui/components/input'
import { Switch } from '@solipaw/ui/components/switch'
import { CatalogFeedback, FormDialog, Labeled, useCatalog } from '@/components/catalog-ui'
import { DialogBody, EditDialog } from '@/components/ops-ui'
import { ops } from '@/lib/ops'

const path = 'admin/browser-licenses'

export function BrowserLicense({ ownerId, onClose }: { ownerId: number; onClose(): void }) {
  const query = useCatalog<BrowserLicenseView>(path + '?ownerId=' + ownerId)
  const title = '浏览器并发授权 · 用户 #' + ownerId
  return query.data ? <Editor title={title} data={query.data} onClose={onClose} /> :
    <EditDialog title={title} open onOpenChange={open => { if (!open) onClose() }}>
      <DialogBody><CatalogFeedback {...query} /></DialogBody>
    </EditDialog>
}

function Editor({ title, data, onClose }: { title: string; data: BrowserLicenseView; onClose(): void }) {
  const [count, setCount] = useState(String(data.maxConcurrency))
  const [revoked, setRevoked] = useState(data.revoked)
  const [reason, setReason] = useState('')
  const body = browserLicenseChange.safeParse({
    ownerId: data.ownerId, revision: data.revision, maxConcurrency: Number(count), revoked, reason,
  })
  async function save() {
    if (!body.success) throw new Error('请核对并发数和调整原因')
    await ops(path, { method: 'POST', body: body.data })
  }
  return <FormDialog title={title} description={'当前账号在 ' + data.devices + ' 台设备上共占用 ' + data.active + ' 个名额。每台设备单独计算并发上限，访客和其他账号的用量不占本账号的名额。'}
    confirmLabel="保存授权" onSave={save} onClose={onClose}
    submitDisabled={!body.success || (Number(count) === data.maxConcurrency && revoked === data.revoked)}
    beforeSave={{ title: '确认修改浏览器授权？', description: revoked
      ? '停用后当前账号的内核将在下次续期时关闭，请先确认工作已保存。'
      : '每台设备允许同时运行 ' + count + ' 个浏览器。调低上限只影响新启动的实例。' }}>
    <Labeled label="单设备并发上限" htmlFor="license-limit">
      <Input id="license-limit" type="number" min={1} max={10000} step={1} required value={count} onChange={e => setCount(e.target.value)} />
    </Labeled>
    <Labeled label="停用账号授权" htmlFor="license-revoke">
      <Switch id="license-revoke" checked={revoked} onCheckedChange={setRevoked} />
    </Labeled>
    <Labeled label="调整原因" htmlFor="license-reason">
      <Input id="license-reason" required minLength={2} maxLength={200} value={reason} onChange={e => setReason(e.target.value)} />
    </Labeled>
  </FormDialog>
}
