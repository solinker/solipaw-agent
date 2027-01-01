'use client'

import { useState } from 'react'
import { fingerprintQuotaUpdateSchema, type FingerprintOverrides, type FingerprintQuotaView } from '@solipaw/contracts'
import { Input } from '@solipaw/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@solipaw/ui/components/native-select'
import { CatalogFeedback, FormDialog, Labeled, useCatalog } from '@/components/catalog-ui'
import { DialogBody, EditDialog } from '@/components/ops-ui'
import { ops } from '@/lib/ops'
import { dateTime } from './records'

const path = 'admin/fingerprint-quotas'
const labels = { total: '配置总数', daily: '每日新建数' }
type Field = keyof FingerprintOverrides
type Value = FingerprintOverrides[Field] | ''
const format = (value: Value) => value === 'inherit' ? '继承平台默认' : value === null ? '不限' : value === '' ? '待填写' : value + ' 个'
const mode = (value: Value) => value === 'inherit' ? 'inherit' : value === null ? 'unlimited' : 'custom'

type Props = { ownerId: number | null; onClose: () => void; onSaved: () => void }

export function FingerprintQuotas({ ownerId, onClose, onSaved }: Props) {
  const query = useCatalog<FingerprintQuotaView>(path + (ownerId === null ? '' : '?ownerId=' + ownerId))
  const title = ownerId === null ? '平台指纹配置配额' : '指纹配置配额 · 用户 #' + ownerId
  return query.data ? <Editor data={query.data} title={title} onClose={onClose} onSaved={onSaved} /> :
    <EditDialog title={title} open onOpenChange={open => { if (!open) onClose() }}>
      <DialogBody><CatalogFeedback {...query} /></DialogBody>
    </EditDialog>
}

function Editor({ data, title, onClose, onSaved }: Omit<Props, 'ownerId'> & { data: FingerprintQuotaView; title: string }) {
  const { ownerId, revision, platformRevision, lastChange } = data
  const [limits, setLimits] = useState<Record<Field, Value>>(data.limits)
  const [reason, setReason] = useState('')
  const body = fingerprintQuotaUpdateSchema.safeParse({ ownerId, revision, platformRevision, limits, reason })
  const unchanged = limits.total === data.limits.total && limits.daily === data.limits.daily
  const scope = ownerId === null ? '所有继承平台默认值的用户' : '用户 #' + ownerId
  async function save() {
    if (!body.success) throw new Error('请核对配额和调整原因。')
    await ops(path, { method: 'POST', body: body.data })
    onSaved()
  }
  function field(key: Field) {
    const id = 'quota-' + key
    const value = limits[key]
    const set = (next: Value) => setLimits(current => ({ ...current, [key]: next }))
    const usage = data.used ? '已用 ' + data.used[key] + ' 个，当前上限 ' + format(data.effective[key]) : ''
    return <div className="grid content-start gap-2">
      <Labeled label={labels[key]} htmlFor={id} description={usage}>
        <NativeSelect id={id} value={mode(value)} className="w-full"
          onChange={event => set(event.target.value === 'inherit' ? 'inherit' : event.target.value === 'unlimited' ? null : '')}>
          {ownerId !== null && <NativeSelectOption value="inherit">继承平台默认（{format(data.platform[key])}）</NativeSelectOption>}
          <NativeSelectOption value="unlimited">不限</NativeSelectOption>
          <NativeSelectOption value="custom">指定上限</NativeSelectOption>
        </NativeSelect>
      </Labeled>
      {mode(value) === 'custom' && <Input type="number" aria-label={labels[key] + '上限'} required step={1} min={0} max={2147483647}
        placeholder="填写非负整数" value={value ?? ''} onChange={event => set(event.target.value === '' ? '' : event.target.valueAsNumber)} />}
    </div>
  }
  return <FormDialog title={title} description="只影响新建、复制和导入，已有配置仍可编辑和打开。每日名额在 UTC 零点重置。"
    confirmLabel="保存配额" submitDisabled={unchanged || !body.success} onClose={onClose} onSave={save}
    beforeSave={{ title: '确认调整指纹配置配额？',
      description: '本次调整将立即对' + scope + '生效。配置总数 ' + format(limits.total) + '，每日新建数 ' + format(limits.daily) + '。' }}>
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      {field('total')}
      {field('daily')}
      <p className="col-span-full text-xs text-muted-foreground">任一上限为 0 时暂停新建。删除配置会释放总数名额，已用的每日名额不返还。</p>
      <Labeled label="调整原因" htmlFor="quota-reason" className="col-span-full">
        <Input id="quota-reason" required minLength={2} maxLength={200} value={reason} onChange={event => setReason(event.target.value)}
          placeholder="填写 2 至 200 个字，避免录入个人信息" />
      </Labeled>
      {lastChange && <p className="col-span-full break-all text-xs text-muted-foreground">
        上次调整 {dateTime(lastChange.at)} · 操作人 #{lastChange.adminId} · {lastChange.reason}
      </p>}
    </div>
  </FormDialog>
}
