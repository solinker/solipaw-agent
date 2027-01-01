import { app } from 'electron'
import path from 'node:path'

/** 打包后图标在 resources/icons；开发时从 apps/electron/resources/icons 读取。 */
export function desktopIconPath(name: string) {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icons', name)
    : path.resolve(__dirname, '../../resources/icons', name)
}
