/// <reference lib="dom" />
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import {
  CORE_PORT_MESSAGE, type AppearanceMode, type BackgroundSettings, type DesktopBridge, type PickPathsOptions, type ShellCommand, type ShellState,
} from '@solipaw/api/desktop/bridge'
import { ABOUT_NAME, BRAND_NAME, SHORT_NAME } from '../shared/brand'
import { IPC } from '../shared/channels'

// 只暴露固定操作，不暴露 ipcRenderer 或由页面指定的通道。main 核对每次调用来自工作台来源或兜底页。
const bridge: DesktopBridge = {
  productName: BRAND_NAME,
  productShortName: SHORT_NAME,
  productAboutName: ABOUT_NAME,
  shell: {
    getState: () => ipcRenderer.invoke(IPC.shellGet) as Promise<ShellState>,
    onState(listener) {
      const callback = (_event: IpcRendererEvent, state: ShellState) => listener(state)
      ipcRenderer.on(IPC.shellUpdated, callback)
      return () => ipcRenderer.removeListener(IPC.shellUpdated, callback)
    },
    execute: (command: ShellCommand) => ipcRenderer.invoke(IPC.shellExecute, command) as Promise<void>,
  },
  appearance: {
    readPreferences: () => ipcRenderer.invoke(IPC.appearanceRead),
    savePreferences: (value) => ipcRenderer.invoke(IPC.appearanceSave, value),
    get: () => ipcRenderer.invoke(IPC.appearanceGet) as Promise<AppearanceMode>,
    set: (mode: AppearanceMode) => ipcRenderer.invoke(IPC.appearanceSet, mode) as Promise<void>,
  },
  background: {
    get: () => ipcRenderer.invoke(IPC.backgroundGet) as Promise<BackgroundSettings>,
    set: (patch: Partial<BackgroundSettings>) => ipcRenderer.invoke(IPC.backgroundSet, patch) as Promise<BackgroundSettings>,
  },
  onNavigate(listener) {
    const callback = (_event: IpcRendererEvent, path: string) => listener(path)
    ipcRenderer.on(IPC.navigate, callback)
    return () => ipcRenderer.removeListener(IPC.navigate, callback)
  },
  pickFile: () => ipcRenderer.invoke(IPC.pickFile) as Promise<string | null>,
  pickFolder: () => ipcRenderer.invoke(IPC.pickFolder) as Promise<string | null>,
  testNotification: (body) => ipcRenderer.invoke(IPC.testNotification, body),
  pickPaths: (options: PickPathsOptions) => ipcRenderer.invoke(IPC.pickPaths, options) as Promise<string[]>,
  // 拖进页面的文件、文件夹的本机路径：只读路径，不经 main，也不给页面读文件的能力。
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  clearCache: () => ipcRenderer.invoke(IPC.clearCache) as Promise<void>,
  reportError: (report) => ipcRenderer.send(IPC.reportError, report),
  connectCore: () => ipcRenderer.send(IPC.coreConnect),
}

// MessagePort 不能经 contextBridge 传递；按 Electron 推荐做法用 window.postMessage 转交给页面。
// 目标 origin 由 main 按当前主框架给出（工作台来源），页面已离开时消息被丢弃。
ipcRenderer.on(IPC.corePort, (event, target: unknown) => {
  if (typeof target === 'string') window.postMessage({ type: CORE_PORT_MESSAGE }, target, event.ports)
})

contextBridge.exposeInMainWorld('solipaw', bridge)
window.addEventListener('online', () => {
  void bridge.shell.execute('network-restored').catch(() => undefined)
})
