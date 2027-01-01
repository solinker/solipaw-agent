import type { AppearancePreferences } from '@solipaw/contracts/appearance-preferences'
/**
 * Page ↔ desktop main: the fixed operations the preload exposes as `window.solipaw` to the workbench
 * and the bundled startup window. Pages cannot name IPC channels or URLs.
 * No runtime dependencies: the sandboxed preload bundles this module (`@solipaw/api/desktop/bridge`).
 */

// v127 binds turn grants to dataset IDs and an explicit current producer. The preload handshake is unchanged.
export const DESKTOP_CONTRACT_VERSION = 127
export const MIN_CLIENT_CONTRACT_VERSION = 116

/** `window.postMessage` type that carries the core MessagePort to the page. */
export const CORE_PORT_MESSAGE = 'solipaw:core-port'

/** Workbench destinations of the tray and app menu (the page routes them client-side). */
export const workbenchPaths = {
  fingerprints: '/fingerprints',
  settings: '/settings',
} as const
export type WorkbenchRoute = keyof typeof workbenchPaths
/** First page the desktop window loads. */
export const WORKBENCH_HOME = workbenchPaths.fingerprints

export const shellCommands = [
  'minimize', 'toggle-maximize', 'close', 'toggle-fullscreen',
  'check-updates', 'open-logs', 'open-notification-settings', 'copy-version', 'quit',
  /** Act on the pending update: install after an explicit click (asks again before closing open browsers), or start downloading (`available`). */
  'install-update', 'download-installer', 'network-restored',
  /** Bring the workbench back to the foreground. */
  'focus',
  /** Offline page: load the workbench again. */
  'retry',
] as const
export type ShellCommand = (typeof shellCommands)[number]
export const isShellCommand = (value: unknown): value is ShellCommand => shellCommands.includes(value as ShellCommand)

export const appearanceModes = ['system', 'light', 'dark'] as const
export type AppearanceMode = (typeof appearanceModes)[number]
export const isAppearanceMode = (value: unknown): value is AppearanceMode => appearanceModes.includes(value as AppearanceMode)

export interface UpdateState {
  /** `available`: a newer version that this install cannot apply itself (macOS without a Developer ID signature); the client downloads the installer to Downloads when asked, then opens it to install. */
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'verifying' | 'downloaded' | 'installing' | 'error'
  /** Present while main is withholding access or draining open browsers. */
  gate?: { status: 'checking' | 'unavailable' } | { status: 'required' | 'draining'; minimumVersion: string | null; offeredVersion: string | null }
  activeBrowsers?: number
  manualInstall?: boolean
  /** The newer version while `available`, `downloading` or `downloaded`. */
  release?: UpdateRelease
  percent?: number
  message?: string
}

export function desktopUpdateAction(update: UpdateState | undefined): { command: ShellCommand; label: string; busy: boolean } {
  if (update?.gate?.status === 'draining') return { command: 'check-updates', label: '等待浏览器关闭', busy: true }
  switch (update?.status) {
    case 'downloaded': return { command: 'install-update', label: '安装更新', busy: false }
    case 'available': return { command: 'install-update', label: '立即更新', busy: false }
    case 'downloading': return { command: 'install-update', label: '正在下载更新…', busy: true }
    case 'verifying': return { command: 'install-update', label: '正在校验更新…', busy: true }
    case 'installing': return { command: 'install-update', label: '正在安装更新…', busy: true }
    case 'checking': return { command: 'check-updates', label: '检查更新', busy: true }
    default: return { command: 'check-updates', label: '检查更新', busy: false }
  }
}

export interface UpdateRelease {
  version: string
  /** Release date (ISO 8601) from the update manifest. */
  date?: string
  /** Release notes from the update manifest, plain text or Markdown. */
  notes?: string
}

export interface ShellState {
  version: string
  /** `DESKTOP_CONTRACT_VERSION` the client was built with. */
  contractVersion: number
  platform: 'darwin' | 'win32' | 'linux'
  arch: string
  fullscreen: boolean
  update: UpdateState
}

/** What the window close button does: hide to the tray (menu bar on macOS), quit, or ask each time. */
export const closeActions = ['ask', 'tray', 'quit'] as const
export type CloseAction = (typeof closeActions)[number]

/** Per-computer preferences for running in the background (`DesktopBridge.background`). */
export interface BackgroundSettings {
  /** Keeps the system from idle sleep while the client runs, so open browsers can stay connected. */
  preventSleep: boolean
  closeAction: CloseAction
}

export type NotificationResult = 'submitted' | 'unsupported' | 'rate-limited' | 'failed' | 'unconfirmed'

/**
 * A runtime error the page caught (an error boundary, `window` `error`, an unhandled rejection), sent to main for
 * `main.log` (event `renderer.error`). Structure only: ids, counts and states in `context`, never page text, parameter
 * values or credentials. Main validates and clips every field.
 */
export interface ClientErrorReport {
  source: 'boundary' | 'window' | 'rejection'
  /** Which part of the page failed, a short name such as `conversation-node`. */
  area: string
  name: string
  message: string
  stack?: string
  /** React's component stack (error boundaries only): names the component that threw. */
  componentStack?: string
  digest?: string
  /** The page path without query. */
  route: string
  context?: Record<string, string | number | boolean>
}

export type PickPathsOptions = { kind: 'files'; filters?: { name: string; extensions: string[] }[] } | { kind: 'folders' }

export interface DesktopBridge {
  /** Display name of the installed edition, independent of the workbench language. */
  readonly productName: string
  readonly productShortName: string
  readonly productAboutName: string
  shell: {
    getState(): Promise<ShellState>
    onState(listener: (state: ShellState) => void): () => void
    execute(command: ShellCommand): Promise<void>
  }
  appearance: {
    readPreferences(): Promise<AppearancePreferences>
    savePreferences(value: AppearancePreferences): Promise<void>
    get(): Promise<AppearanceMode>
    set(mode: AppearanceMode): Promise<void>
  }
  /** Tray, menu and notification navigation: a workbench path. */
  onNavigate(listener: (path: string) => void): () => void
  /** System file picker; the path of the chosen file, or null when cancelled. */
  pickFile(): Promise<string | null>
  /** System folder picker; the chosen folder, or null when cancelled. */
  pickFolder(): Promise<string | null>
  /**
   * System picker that takes several files (`filters`: allowed extensions without the dot) or several folders; the
   * chosen paths, empty when cancelled. Clients built before it do not have it.
   */
  pickPaths?(options: PickPathsOptions): Promise<string[]>
  /**
   * Local path of a file or folder dropped onto the page (Electron `webUtils.getPathForFile`); empty when it has none.
   * Clients built before it do not have it.
   */
  pathForFile?(file: File): string
  /** Hands a caught page error to main's log. Fire and forget; clients built before it do not have it. */
  reportError(report: ClientErrorReport): void
  /** Tests system notifications in main. */
  testNotification(body: string): Promise<NotificationResult>
  /** Background preferences of this computer. Clients built before it do not have it. */
  background?: {
    get(): Promise<BackgroundSettings>
    set(patch: Partial<BackgroundSettings>): Promise<BackgroundSettings>
  }
  /**
   * Clears the client window's own caches (HTTP, code and GPU caches of the workbench session), Settings → Storage.
   * Sign-ins and page data stay. Clients built before it do not have it.
   */
  clearCache?(): Promise<void>
  /** Requests a new core connection; the port arrives as `window.postMessage({ type: CORE_PORT_MESSAGE })`. */
  connectCore(): void
}
