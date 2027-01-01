import { Menu, nativeTheme, Tray } from 'electron'
import { BRAND_NAME } from '../shared/brand'
import type { UpdateState } from '@solipaw/api/desktop/bridge'
import { desktopIconPath } from './icons'
import { trayMenuTemplate, trayStatusLabel, type MenuActions } from './tray-menu'

export function createAppTray(actions: MenuActions) {
  let activeBrowsers = 0
  let update: UpdateState = { status: 'idle' }
  const iconPath = () => {
    const running = activeBrowsers > 0
    if (process.platform === 'darwin') return desktopIconPath(running ? 'trayBusyTemplate.png' : 'trayTemplate.png')
    // Windows 的任务栏与应用可以使用不同的明暗模式。
    const dark = process.platform === 'win32' ? nativeTheme.shouldUseDarkColorsForSystemIntegratedUI : nativeTheme.shouldUseDarkColors
    return desktopIconPath(`tray${running ? '-busy' : ''}${dark ? '-white' : ''}.${process.platform === 'win32' ? 'ico' : 'png'}`)
  }
  const tray = new Tray(iconPath())
  const updateIcon = () => tray.setImage(iconPath())
  if (process.platform !== 'darwin') nativeTheme.on('updated', updateIcon)
  if (process.platform !== 'darwin') tray.on('click', actions.openWindow)
  if (process.platform !== 'linux') tray.on('double-click', actions.openWindow)
  const render = () => {
    const status = trayStatusLabel(activeBrowsers)
    tray.setToolTip(status ? `${BRAND_NAME}\n${status}` : BRAND_NAME)
    tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate({ ...actions, update, activeBrowsers })))
  }
  render()
  return {
    setUpdateState(state: UpdateState) {
      update = state
      render()
    },
    /** Core 上报打开的浏览器数量，用于更新托盘图标。 */
    setActiveBrowsers(count: number) {
      if (count === activeBrowsers) return
      activeBrowsers = count
      updateIcon()
      render()
    },
    destroy() {
      nativeTheme.removeListener('updated', updateIcon)
      tray.destroy()
    },
  }
}
