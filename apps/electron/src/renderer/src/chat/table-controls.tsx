import { useId, useRef, useState } from 'react'
import { ArrowUp, ArrowUpDown, Filter, Plus, RotateCcw, Sigma, X } from 'lucide-react'
import { isTableNumber, queryLimits, taskTableLimits, type TableFilter, type TableSort } from '@solipaw/task-data'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { NativeSelect, NativeSelectOption as Option } from '@solipaw/ui/components/native-select'
import { useLocale } from '@/i18n/locale-provider'

export type TableSettings = {
  filters: TableFilter[]
  sort: TableSort[]
  summary?: { column: number; groupBy?: number }
}

type Props = {
  headers: string[]
  settings: TableSettings
  onChange(value: TableSettings): void
  disabled: boolean
}

const operators: Record<TableFilter['op'], [string, string]> = {
  contains: ['包含', 'Contains'], equals: ['等于', 'Equals'], notEquals: ['不等于', 'Does not equal'],
  empty: ['为空', 'Is empty'], notEmpty: ['非空', 'Is not empty'],
  gt: ['大于', 'Greater than'], gte: ['大于等于', 'At least'], lt: ['小于', 'Less than'], lte: ['小于等于', 'At most'],
}

type Panel = 'filter' | 'sort' | 'summary'

export function TableControls({ headers, settings, onChange, disabled }: Props) {
  const { locale } = useLocale()
  const say = (zh: string, en: string) => locale === 'en-US' ? en : zh
  const { filters, sort, summary } = settings
  const [openPanel, setPanel] = useState<Panel>()
  const panel = openPanel === 'summary' && !summary ? undefined : openPanel
  const controls = useId()
  const body = useRef<HTMLDivElement>(null)
  const nextColumn = headers.findIndex((_, index) => !sort.some(rule => rule.column === index))
  const blocked = disabled || !headers.length
  const columns = (excludeSorted = false, selected?: number) => headers.map((header, index) => (
    <Option key={index} value={index} disabled={excludeSorted && selected !== index && sort.some(rule => rule.column === index)}>
      {header}
    </Option>
  ))

  function add(kind: 'filter' | 'sort') {
    if (kind === 'filter') {
      onChange({ ...settings, filters: [...filters, { column: 0, op: 'contains', value: '' }] })
    } else if (nextColumn !== -1) {
      onChange({ ...settings, sort: [...sort, { column: nextColumn, direction: 'asc', mode: 'text' }] })
    }
    requestAnimationFrame(() => { if (body.current) body.current.scrollTop = body.current.scrollHeight })
  }

  function toggle(kind: Panel) {
    if (panel === kind) return setPanel(undefined)
    setPanel(kind)
    if (kind === 'filter' && !filters.length) add('filter')
    if (kind === 'sort' && !sort.length) add('sort')
    if (kind === 'summary' && !summary) onChange({ ...settings, summary: { column: 0 } })
  }

  function updateFilter(index: number, filter: TableFilter) {
    onChange({ ...settings, filters: filters.map((entry, i) => i === index ? filter : entry) })
  }
  function updateSort(index: number, patch: Partial<TableSort>) {
    onChange({ ...settings, sort: sort.map((entry, i) => i === index ? { ...entry, ...patch } : entry) })
  }

  const tabs = [
    { id: 'filter', label: say('筛选', 'Filter'), icon: Filter, count: filters.length },
    { id: 'sort', label: say('排序', 'Sort'), icon: ArrowUpDown, count: sort.length },
    { id: 'summary', label: say('汇总', 'Summary'), icon: Sigma, count: summary ? 1 : 0 },
  ] as const
  return (
    <div className="@container shrink-0 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {tabs.map(({ id, label, icon: Icon, count }) => (
          <Button key={id} type="button" size="sm" variant={count ? 'secondary' : 'outline'}
            aria-expanded={panel === id} aria-controls={panel === id ? controls : undefined}
            data-testid={'collection-' + id} disabled={blocked} onClick={() => toggle(id)}>
            <Icon />{label}
            {count > 0 && id !== 'summary' && <span className="text-muted-foreground tabular-nums">{count}</span>}
          </Button>
        ))}
        <Button type="button" size="sm" variant="ghost" className="ml-auto" data-testid="collection-settings-reset"
          disabled={disabled || !(filters.length || sort.length || summary)}
          onClick={() => { onChange({ filters: [], sort: [] }); setPanel(undefined) }}>
          <RotateCcw />{say('重置', 'Reset')}
        </Button>
      </div>
      {panel && <div ref={body} id={controls} key={panel}
        className="bg-muted/50 max-h-[18vh] space-y-2 overflow-y-auto rounded-lg border p-2 text-xs">
        {panel === 'filter' && <>
          {filters.map((filter, index) => {
            const empty = filter.op === 'empty' || filter.op === 'notEmpty'
            const numeric = ['gt', 'gte', 'lt', 'lte'].includes(filter.op)
            const value = filter.value ?? ''
            return (
              <div key={index} className="grid grid-cols-[1fr_1fr_auto] items-center gap-1.5 @lg:grid-cols-[1.4fr_1fr_1.4fr_auto]">
                <NativeSelect size="sm" className="w-full min-w-0" value={filter.column} disabled={blocked}
                  aria-label={say('筛选列', 'Filter column') + ' ' + (index + 1)} data-testid={'collection-filter-column-' + index}
                  onChange={e => updateFilter(index, { ...filter, column: Number(e.target.value) })}>
                  {columns()}
                </NativeSelect>
                <NativeSelect size="sm" className="w-full min-w-0" value={filter.op} disabled={blocked}
                  aria-label={say('条件', 'Condition') + ' ' + (index + 1)} data-testid={'collection-filter-op-' + index}
                  onChange={e => {
                    const op = e.target.value as TableFilter['op']
                    updateFilter(index, op === 'empty' || op === 'notEmpty' ? { column: filter.column, op } : { column: filter.column, op, value })
                  }}>
                  {Object.entries(operators).map(([op, text]) => <Option key={op} value={op}>{say(...text)}</Option>)}
                </NativeSelect>
                {!empty && <Input className="col-span-2 h-7 @lg:col-span-1" value={value} disabled={blocked}
                  maxLength={taskTableLimits.cellCharacters} inputMode={numeric ? 'decimal' : 'text'}
                  aria-invalid={numeric && !isTableNumber(value)} placeholder={numeric ? say('输入数值', 'Number') : say('输入文本', 'Text')}
                  aria-label={say('筛选值', 'Filter value') + ' ' + (index + 1)} data-testid={'collection-filter-value-' + index}
                  onChange={e => updateFilter(index, { ...filter, value: e.target.value })} />}
                <Button type="button" size="icon-sm" variant="ghost" className="col-start-3 row-start-1 @lg:col-start-4"
                  aria-label={say('移除筛选', 'Remove filter') + ' ' + (index + 1)} disabled={disabled}
                  data-testid={'collection-filter-remove-' + index}
                  onClick={() => onChange({ ...settings, filters: filters.filter((_, i) => i !== index) })}><X /></Button>
              </div>
            )
          })}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="xs" variant="outline" disabled={blocked || filters.length >= queryLimits.filters}
              data-testid="collection-filter-add" onClick={() => add('filter')}><Plus />{say('添加条件', 'Add condition')}</Button>
            <span className="text-muted-foreground">{say('同时满足所有条件', 'Match all conditions')}</span>
          </div>
        </>}
        {panel === 'sort' && <>
          {sort.map((rule, index) => (
            <div key={index} className="grid grid-cols-[1fr_1fr_auto] items-center gap-1.5 @lg:grid-cols-[2fr_1fr_1fr_auto]">
              <NativeSelect className="col-span-2 w-full min-w-0 @lg:col-span-1" size="sm" disabled={blocked} value={rule.column}
                aria-label={say('排序列', 'Sort column') + ' ' + (index + 1)} data-testid={'collection-sort-column-' + index}
                onChange={e => updateSort(index, { column: Number(e.target.value) })}>
                {columns(true, rule.column)}
              </NativeSelect>
              <NativeSelect className="w-full min-w-0" size="sm" disabled={blocked} value={rule.mode}
                aria-label={say('排序方式', 'Sort type') + ' ' + (index + 1)} data-testid={'collection-sort-mode-' + index}
                onChange={e => updateSort(index, { mode: e.target.value as TableSort['mode'] })}>
                <Option value="text">{say('文本', 'Text')}</Option>
                <Option value="number">{say('数值', 'Number')}</Option>
              </NativeSelect>
              <NativeSelect className="w-full min-w-0" size="sm" disabled={blocked} value={rule.direction}
                aria-label={say('排序方向', 'Sort order') + ' ' + (index + 1)} data-testid={'collection-sort-direction-' + index}
                onChange={e => updateSort(index, { direction: e.target.value as TableSort['direction'] })}>
                <Option value="asc">{say('升序', 'Ascending')}</Option>
                <Option value="desc">{say('降序', 'Descending')}</Option>
              </NativeSelect>
              <div className="col-start-3 row-start-1 flex items-center @lg:col-start-4">
                <Button type="button" size="icon-sm" variant="ghost" disabled={disabled || !index}
                  aria-label={say('提高排序优先级', 'Move sort up') + ' ' + (index + 1)}
                  data-testid={'collection-sort-up-' + index} onClick={() => {
                    const next = sort.slice()
                    next.splice(index - 1, 0, ...next.splice(index, 1))
                    onChange({ ...settings, sort: next })
                  }}><ArrowUp /></Button>
                <Button type="button" size="icon-sm" variant="ghost" disabled={disabled}
                  aria-label={say('移除排序', 'Remove sort') + ' ' + (index + 1)} data-testid={'collection-sort-remove-' + index}
                  onClick={() => onChange({ ...settings, sort: sort.filter((_, i) => i !== index) })}><X /></Button>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="xs" variant="outline" disabled={blocked || nextColumn === -1 || sort.length >= queryLimits.sort}
              data-testid="collection-sort-add" onClick={() => add('sort')}><Plus />{say('添加排序', 'Add sort')}</Button>
            <span className="text-muted-foreground">{say('按从上到下的顺序排序', 'Top rows have higher priority')}</span>
          </div>
        </>}
        {panel === 'summary' && summary && <>
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid min-w-32 flex-1 gap-1">
              {say('汇总列', 'Summarize column')}
              <NativeSelect size="sm" className="w-full min-w-0" value={summary.column} disabled={blocked}
                data-testid="collection-summary-column"
                onChange={e => onChange({ ...settings, summary: { ...summary, column: Number(e.target.value) } })}>
                {columns()}
              </NativeSelect>
            </label>
            <label className="grid min-w-32 flex-1 gap-1">
              {say('分组列', 'Group by')}
              <NativeSelect size="sm" className="w-full min-w-0" value={summary.groupBy ?? 'all'} disabled={blocked}
                data-testid="collection-summary-group" onChange={e => onChange({
                  ...settings, summary: { column: summary.column, groupBy: e.target.value === 'all' ? undefined : Number(e.target.value) },
                })}>
                <Option value="all">{say('不分组', 'All rows')}</Option>
                {columns()}
              </NativeSelect>
            </label>
            <Button type="button" size="sm" variant="outline" data-testid="collection-summary-off" disabled={disabled}
              onClick={() => { onChange({ filters, sort }); setPanel(undefined) }}>{say('返回明细', 'Show rows')}</Button>
          </div>
          <p className="text-muted-foreground">{say('数值统计忽略空值、非数字和带前导零的编号。', 'Numeric statistics skip blanks, non-numbers and IDs with leading zeros.')}</p>
        </>}
      </div>}
    </div>
  )
}
