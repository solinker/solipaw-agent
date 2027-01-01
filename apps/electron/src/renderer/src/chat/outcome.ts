import type { BrowserProgress } from '@solipaw/api/desktop'

export const outcomeText: Record<NonNullable<BrowserProgress['outcome']>, string> = {
  idle: '尚未观察页面',
  observed: '已读取页面',
  pending: '操作已发出，等待复查',
  changed: '页面有变化，需核对预期结果',
  unchanged: '未观察到页面变化',
  uncertain: '结果未确认，请核对后再操作',
  interrupted: '接管后需重新读取页面',
}
