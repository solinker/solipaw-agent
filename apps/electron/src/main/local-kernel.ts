import type { KernelFamily } from '@solipaw/contracts'
import { realpath } from 'node:fs/promises'
import type { BrowserWindow, Dialog } from 'electron'

/** 路径不经过页面；先让用户在原生窗口里确认会运行哪个应用，再交给 core 检查协议。 */
export async function chooseKernelFile(
  dialog: Pick<Dialog, 'showOpenDialog' | 'showMessageBox'>,
  window: BrowserWindow,
  active: () => boolean,
  family: KernelFamily
): Promise<string | null> {
  if (!active()) return null
  const name = family === 'firefox' ? 'Firefox' : 'Chromium'
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    title: `选择本机 ${name} 内核`,
    message: '请选择可信的 SoliBrowser 可执行文件或应用。',
    properties: ['openFile'],
    ...(process.platform === 'win32' && { filters: [{ name, extensions: ['exe'] }] }),
  })
  if (canceled || filePaths.length !== 1 || !active()) return null
  const selection = await realpath(filePaths[0]!)
  if (selection.length > 4096 || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(selection)) return null
  const { response } = await dialog.showMessageBox(window, {
    type: 'warning',
    message: `信任并运行这个 ${name} 内核？`,
    detail: selection + '\n\n将运行此程序检查兼容性。通过后，开发版中同一内核大版本的所有配置都会使用它，即使取消编辑也会保留。仅选择来自可信来源的程序。',
    buttons: ['取消', '信任并检查'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  return response === 1 && active() ? selection : null
}
