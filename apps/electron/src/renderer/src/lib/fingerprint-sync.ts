import type { FingerprintSnapshotItem, FingerprintSyncItem } from '@solipaw/contracts'

export const syncLabels: Record<FingerprintSnapshotItem, string> = {
  cookies: 'Cookie',
  storage: '网站数据',
  localStorage: '网站本地存储',
  indexedDB: '网站数据库',
  bookmarks: '书签',
  session: '标签页',
  history: '历史记录',
  extensions: '扩展数据',
  preferences: '浏览器偏好',
}

export const syncGroups = [
  { title: '网站与扩展', items: ['cookies', 'localStorage', 'extensions'] },
  { title: '浏览器数据', items: ['bookmarks', 'session', 'history', 'preferences'] },
] as const

export const syncHints: Partial<Record<FingerprintSyncItem, string>> = {
  cookies: '包含所有网站的 Cookie，可能包含登录信息。',
  localStorage: '包含 Local Storage，可能含有部分扩展数据。',
  extensions: '同步扩展保存的数据，可能包含敏感信息。',
  bookmarks: '同步书签和文件夹。恢复时会替换此配置的本机书签。',
  session: '包含标签页及其会话存储。',
  preferences: '仅同步书签栏是否显示和默认页面缩放。',
}
