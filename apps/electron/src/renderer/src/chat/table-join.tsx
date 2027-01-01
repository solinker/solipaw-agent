import { NativeSelect, NativeSelectOption as Option } from '@solipaw/ui/components/native-select'
import { useLocale } from '@/i18n/locale-provider'
import type { TaskTableSource } from '@solipaw/api/desktop'
import type { JoinOptions } from '@solipaw/task-data'

export type LinkSettings = JoinOptions & { replyId: string }
export const emptyLink: LinkSettings = { replyId: '', kind: 'left', leftColumn: -1, rightColumn: -1 }

type Props = {
  sources: TaskTableSource[]
  left: string[]
  right?: string[]
  value: LinkSettings
  onChange(link: LinkSettings): void
  disabled: boolean
}

export function TableJoin({ sources, left, right, value, onChange, disabled }: Props) {
  const { t, locale } = useLocale()
  const selected = sources.find(entry => entry.replyId === value.replyId)
  const column = (label: string, key: 'leftColumn' | 'rightColumn', headers: string[]) => (
    <label className="flex min-w-0 flex-col gap-1">{t(label)}
      <NativeSelect className="w-full min-w-0" size="sm" disabled={disabled} value={value[key]}
        data-testid={'collection-join-' + key} onChange={e => onChange({ ...value, [key]: Number(e.target.value) })}>
        <Option value="-1">{t('选择匹配列')}</Option>
        {headers.map((header, index) => <Option key={index} value={index}>{header}</Option>)}
      </NativeSelect>
    </label>
  )
  return <div className="@container rounded-lg border bg-muted/40 p-2.5 text-xs">
    <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-[2fr_1fr_1fr_1.35fr]">
      <label className="col-span-2 flex min-w-0 flex-col gap-1 @2xl:col-span-1">{t('当前对话中的另一张表')}
        <NativeSelect className="w-full min-w-0" size="sm" value={value.replyId} disabled={disabled}
          data-testid="collection-join-source" onChange={e => onChange({ ...emptyLink, replyId: e.target.value })}>
          <Option value="">{t('选择表格')}</Option>
          {sources.map(source => <Option key={source.replyId} value={source.replyId}>
            {t('第 {n} 份 · {rows} 行 × {columns} 列', { n: source.ordinal, rows: source.rows, columns: source.columns })}
            {' · '}{new Date(source.updatedAt).toLocaleTimeString(locale)}{source.partial ? ' · ' + t('部分数据') : ''}
          </Option>)}
        </NativeSelect>
      </label>
      {right && <>
        {column('当前表', 'leftColumn', left)}
        {column('关联表', 'rightColumn', right)}
        <label className="col-span-2 flex min-w-0 flex-col gap-1 @2xl:col-span-1">{t('关联方式')}
          <NativeSelect className="w-full min-w-0" size="sm" value={value.kind} disabled={disabled}
            data-testid="collection-join-kind" onChange={e => onChange({ ...value, kind: e.target.value === 'left' ? 'left' : 'inner' })}>
            <Option value="left">{t('保留当前表全部行')}</Option>
            <Option value="inner">{t('仅保留匹配行')}</Option>
          </NativeSelect>
        </label>
      </>}
    </div>
    <p className="text-muted-foreground mt-2">
      {selected?.partial && <strong>{t('关联表仅含部分数据。')} </strong>}
      {sources.length ? t('按原文精确匹配，空白不匹配，重复键会展开为多行。') : t('当前对话暂无其他可用表格。')}
    </p>
  </div>
}
