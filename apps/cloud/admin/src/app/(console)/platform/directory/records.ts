import type { Doc } from '@/lib/ops'

/** Request only attributes needed for the operator directory. */
export const indexes = [
  { path: 'users', label: '产品用户', search: 'email', fields: [['email', '邮箱'], ['name', '显示名称'], ['emailVerified', '邮箱已验证']] },
  { path: 'devices', label: '设备', search: 'name', fields: [['name', '名称'], ['owner', '所有者 ID'], ['appVersion', '客户端版本'], ['lastSeenAt', '最近在线']] },
] as const

export type DirectoryIndex = typeof indexes[number]
export type Search = { text: string; owner: string }
export function directoryPath(index: DirectoryIndex, { text, owner }: Search, page: number) {
  const params = new URLSearchParams({ depth: '0', limit: '20', page: String(page), sort: '-updatedAt', 'select[updatedAt]': 'true' })
  for (const [key] of index.fields) params.set('select[' + key + ']', 'true')
  const scoped = index.path !== 'users' && !!owner
  if (scoped) params.set('where[and][0][owner][equals]', owner)
  if (text) {
    const group = scoped ? 'where[and][1][or]' : 'where[or]'
    params.set(group + '[0][' + index.search + '][contains]', text)
    if (index.path === 'users') params.set(group + '[1][name][contains]', text)
    if (index.path === 'devices' || (/^[1-9]\d{0,9}$/.test(text) && Number(text) <= 2147483647)) {
      const next = index.path === 'users' ? 2 : 1
      params.set(group + '[' + next + '][id][equals]', text)
    }
  }
  return index.path + '?' + params
}

const clock = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' })

export function dateTime(value: string) {
  return Number.isFinite(Date.parse(value)) ? clock.format(new Date(value)) : '—'
}

export function show(doc: Doc, key: string) {
  const value = doc[key]
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'number') return String(value)
  if (typeof value !== 'string' || !value) return '—'
  if (key.endsWith('At')) return dateTime(value)
  return value
}
