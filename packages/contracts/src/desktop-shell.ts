import { z } from 'zod'

/** Fixed desktop actions only; renderer input cannot name IPC channels, paths or URLs. */
export const desktopShellCommandSchema = z.enum([
  'back', 'forward', 'minimize', 'toggle-maximize', 'close', 'quit',
  'toggle-fullscreen', 'check-updates', 'open-logs', 'copy-version',
  'undo', 'redo', 'cut', 'copy', 'paste', 'select-all',
])
export type DesktopShellCommand = z.infer<typeof desktopShellCommandSchema>
export const desktopMenuAppActionSchema = z.enum([
  'newConversation', 'newProject', 'goSettings', 'goTasks', 'goFingerprints',
  'goSkills', 'toggleSidebar', 'toggleWorkPanel',
])
export const desktopMenuActionSchema = z.union([
  desktopMenuAppActionSchema, desktopShellCommandSchema, z.literal('about'),
])
export type DesktopMenuAction = z.infer<typeof desktopMenuActionSchema>
export const desktopMenuStateSchema = z.object({
  locale: z.enum(['zh-CN', 'en-US']),
  actions: z.array(desktopMenuAppActionSchema).max(8),
  sidebarOpen: z.boolean(),
  workPanelOpen: z.boolean(),
  navigationDisabled: z.boolean(),
  workflowFocused: z.boolean(),
  canUndo: z.boolean(),
  canRedo: z.boolean(),
}).strict()
export type DesktopMenuState = z.infer<typeof desktopMenuStateSchema>
export interface DesktopUpdateState {
  status: 'idle' | 'checking' | 'downloading' | 'downloaded' | 'error'
  percent?: number
  message?: string
}
export interface DesktopShellState {
  version: string
  platform: 'darwin' | 'win32' | 'linux'
  arch: string
  canGoBack: boolean
  canGoForward: boolean
  fullscreen: boolean
  update: DesktopUpdateState
}
export interface DesktopShellBridge {
  getState(): Promise<DesktopShellState>
  onState(listener: (state: DesktopShellState) => void): () => void
  execute(command: DesktopShellCommand): Promise<void>
  setMenuState(state: DesktopMenuState): Promise<void>
  onMenuAction(listener: (action: DesktopMenuAction) => void): () => void
}
