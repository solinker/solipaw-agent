/** 字节数：1024 进位，保留两位小数（与 AdsPower 等的缓存列表一致）。 */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${unit ? value.toFixed(2) : value} ${units[unit]}`
}

/** 列表里的时间：年-月-日 时:分（24 小时制）。 */
export function formatDateTime(time: number, locale: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(time).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`
}
