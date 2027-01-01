import type { MenuItemConstructorOptions } from 'electron'
import { BRAND_NAME } from '../shared/brand'
import { desktopUpdateAction, type UpdateState, type WorkbenchRoute } from '@solipaw/api/desktop/bridge'

export interface MenuActions {
  openWindow(): void
  navigate(route: WorkbenchRoute): void
  checkForUpdates(): void
  quit(): void
}

export function updateLabel(update: UpdateState): string {
  return update.status === 'checking' ? '正在检查更新…'
    : update.status === 'downloading' ? `正在下载更新 ${Math.round(update.percent ?? 0)}%`
    : update.status === 'verifying' || update.status === 'installing' ? desktopUpdateAction(update).label
    : update.status === 'downloaded' ? '安装更新…'
    : update.status === 'available' ? `下载新版本 ${update.release?.version ?? ''}…`
    : update.status === 'error' ? '重新检查更新…'
    : '检查更新…'
}

export function trayStatusLabel(activeBrowsers: number): string | null {
  return activeBrowsers > 0 ? `${activeBrowsers} 个浏览器正在使用` : null
}

export function trayMenuTemplate(options: MenuActions & { update: UpdateState; activeBrowsers: number }): MenuItemConstructorOptions[] {
  const busy = desktopUpdateAction(options.update).busy
  const allowed = !options.update.gate || options.update.gate.status === 'draining'
  const status = trayStatusLabel(options.activeBrowsers)
  const go = (route: WorkbenchRoute) => () => {
    options.openWindow()
    options.navigate(route)
  }
  return [
    ...(status ? [{ id: 'browser-status', label: status, enabled: allowed, click: go('fingerprints') }, { type: 'separator' as const }] : []),
    { id: 'open-window', label: `打开 ${BRAND_NAME}`, accelerator: 'CommandOrControl+O', click: options.openWindow },
    { id: 'fingerprints', label: '配置管理', enabled: allowed, click: go('fingerprints') },
    { type: 'separator' },
    { id: 'settings', label: '设置…', enabled: allowed, click: go('settings') },
    { id: 'check-updates', label: updateLabel(options.update), enabled: !busy, click: options.checkForUpdates },
    { type: 'separator' },
    { id: 'quit', label: `退出 ${BRAND_NAME}`, accelerator: 'CommandOrControl+Q', click: options.quit },
  ]
}

/** macOS 应用菜单；Windows 与 Linux 不显示菜单栏。 */
export function appMenuTemplate(options: MenuActions & { update: UpdateState; showAbout(): void; openLogs(): void }): MenuItemConstructorOptions[] {
  const busy = desktopUpdateAction(options.update).busy
  const allowed = !options.update.gate || options.update.gate.status === 'draining'
  const go = (route: WorkbenchRoute) => () => {
    options.openWindow()
    options.navigate(route)
  }
  return [
    { label: BRAND_NAME, submenu: [
      { id: 'about', label: `关于 ${BRAND_NAME}`, click: options.showAbout },
      { id: 'check-updates', label: updateLabel(options.update), enabled: !busy, click: options.checkForUpdates },
      { type: 'separator' },
      { id: 'settings', label: '设置…', accelerator: 'Command+,', enabled: allowed, click: go('settings') },
      { type: 'separator' }, { role: 'services' },
      { type: 'separator' }, { role: 'hide', label: `隐藏 ${BRAND_NAME}` }, { role: 'hideOthers' }, { role: 'unhide' },
      { type: 'separator' }, { id: 'quit', label: `退出 ${BRAND_NAME}`, accelerator: 'Command+Q', click: options.quit },
    ] },
    { label: '文件', submenu: [
      { type: 'separator' }, { role: 'close', label: '关闭窗口' },
    ] },
    { label: '编辑', submenu: [
      { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
      { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' },
      { role: 'selectAll', label: '全选' },
    ] },
    { label: '视图', submenu: [
      { id: 'fingerprints', label: '配置管理', enabled: allowed, click: go('fingerprints') },
      { type: 'separator' }, { role: 'togglefullscreen', label: '切换全屏' },
    ] },
    { role: 'windowMenu', label: '窗口' },
    { role: 'help', label: '帮助', submenu: [{ id: 'open-logs', label: '打开日志文件夹', click: options.openLogs }] },
  ]
}
