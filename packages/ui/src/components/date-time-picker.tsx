'use client'

import * as React from 'react'
import { format, isValid, parse } from 'date-fns'
import { enUS, zhCN } from 'react-day-picker/locale'
import { Button } from './button'
import { Calendar } from './calendar'
import { Input } from './input'
import { Popover, PopoverContent, PopoverTrigger } from './popover'

const DATE = 'yyyy-MM-dd'
const TIME = 'HH:mm:ss'

/** 日期 `2026-12-01`、日期时间 `2026-12-01 09:30:00`（也认没有秒的写法）读成 Date；读不出时 undefined。 */
export function parseDateText(text: string, withTime = false): Date | undefined {
  const trimmed = text.trim()
  if (!trimmed) return undefined
  for (const pattern of withTime ? [`${DATE} ${TIME}`, `${DATE} HH:mm`, DATE] : [DATE]) {
    const date = parse(trimmed, pattern, new Date())
    if (isValid(date)) return date
  }
  return undefined
}

/** Date 写成 `2026-12-01` 或 `2026-12-01 09:30:00`。 */
export const formatDateText = (date: Date, withTime = false) => format(date, withTime ? `${DATE} ${TIME}` : DATE)

/**
 * 日期选择：点 `trigger` 弹出日历，年月可以下拉快速跳转；日期时间还要选时分秒，点确定才写入。只选日期时点一天就写入。
 * 值是文字（`2026-12-01` / `2026-12-01 09:30:00`），和手动输入的写法一样。
 */
export function DateTimePicker({ value, withTime = false, locale, labels, disabled, trigger, onPick }: {
  value: string
  withTime?: boolean
  /** 页面的语言，如 `zh-CN`、`en-US`。 */
  locale?: string
  labels: { now: string; done: string; time: string }
  disabled?: boolean
  trigger: React.ReactElement
  onPick(text: string): void
}) {
  const [open, setOpen] = React.useState(false)
  const [day, setDay] = React.useState<Date | undefined>()
  const [time, setTime] = React.useState('00:00:00')
  const onOpenChange = (next: boolean) => {
    if (next) {
      const current = parseDateText(value, withTime)
      setDay(current)
      setTime(format(current ?? new Date(), TIME))
    }
    setOpen(next)
  }
  const pick = (text: string) => {
    onPick(text)
    setOpen(false)
  }
  const done = () => {
    if (!day) return
    const [hours = 0, minutes = 0, seconds = 0] = time.split(':').map(Number)
    const at = new Date(day)
    at.setHours(hours, minutes, seconds, 0)
    pick(formatDateText(at, true))
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger disabled={disabled} render={trigger} />
      <PopoverContent align="end" className="w-auto p-0">
        <Calendar mode="single" captionLayout="dropdown" startMonth={new Date(1950, 0)} endMonth={new Date(2100, 11)}
          locale={locale?.startsWith('en') ? enUS : zhCN} selected={day} defaultMonth={day ?? new Date()}
          onSelect={(next) => {
            if (!next) return
            if (withTime) setDay(next)
            else pick(formatDateText(next))
          }} />
        <div className="flex items-center gap-2 border-t p-2">
          {withTime ? (
            <Input type="time" step={1} aria-label={labels.time} className="h-7 w-32" value={time}
              onChange={(event) => setTime(event.target.value.length === 5 ? `${event.target.value}:00` : event.target.value)} />
          ) : null}
          <Button type="button" size="xs" variant="ghost" className="ml-auto" onClick={() => pick(formatDateText(new Date(), withTime))}>
            {labels.now}
          </Button>
          {withTime ? <Button type="button" size="xs" disabled={!day} onClick={done}>{labels.done}</Button> : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}
