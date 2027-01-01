import type { DesktopBridge } from '@solipaw/api/desktop/bridge'

declare global {
  interface Window {
    solipaw: DesktopBridge
  }
}

/** preload 暴露的桌面操作。 */
export const desktop = (): DesktopBridge => window.solipaw
