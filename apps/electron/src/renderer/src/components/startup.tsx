import { desktopUpdateAction, type ShellState } from '@solipaw/api/desktop/bridge'
import { Button } from '@solipaw/ui/components/button'
import { LaunchMark } from '@solipaw/ui/components/launch-mark'
import { Progress } from '@solipaw/ui/components/progress'
import { FolderInput, LoaderCircle } from 'lucide-react'
import compactMark from '../../../../resources/branding/solipaw/mark-compact.svg'
import mark from '../../../../resources/branding/solipaw/mark.svg'
import { BRAND_NAME } from '../../../shared/brand'
import { desktop } from '../lib/desktop'

/** Bundled with the application. No login, network assets or Core connection. */
export function Startup({ shell }: { shell: ShellState | null }) {
  const update = shell?.update
  const gate = update?.gate
  const required = gate?.status === 'required'
  const unavailable = gate?.status === 'unavailable'
  const blocked = required || unavailable
  const manualInstall = Boolean(update?.manualInstall)
  const ready = update?.status === 'downloaded'
  const downloading = update?.status === 'downloading'
  const verifying = update?.status === 'verifying'
  const installing = update?.status === 'installing'
  const failed = update?.status === 'error'
  const preparing = required && (update?.status === 'checking' || update?.status === 'available')
  const manualReady = required && ready && manualInstall
  const action = desktopUpdateAction(update)
  const version = update?.release?.version ?? (required ? gate.offeredVersion : null)

  const title = unavailable ? '需要联网验证版本'
    : !required ? (!shell || gate ? '正在检查版本…' : '正在启动工作台…')
    : manualReady ? '安装包已自动打开'
    : ready ? '更新已准备就绪'
    : installing ? '正在安装更新'
    : verifying ? '正在校验安装包'
    : downloading ? '正在下载新版本'
    : failed ? '更新暂时无法完成'
    : preparing ? '正在准备更新'
    : '需要更新客户端'

  const description = unavailable ? '尚未取得可用的版本信息。请连接网络后重试。'
    : manualReady ? '当前版本已停止支持，请按以下步骤完成替换更新。'
    : installing || ready ? '安装完成后将自动重新启动，请稍候。'
    : verifying ? '正在核对安装包完整性，请稍候。'
    : downloading ? (manualInstall ? '当前版本已停止支持，下载完成后将自动打开安装包。' : '当前版本已停止支持，下载完成后将自动安装并重启。')
    : '当前版本已停止支持，请完成更新后继续使用。'

  const primaryBusy = !manualReady && (preparing || action.busy)
  const primaryLabel = manualReady ? '退出当前版本'
    : ready ? '立即安装并重启'
    : installing ? '正在安装并重启…'
    : verifying ? '正在校验更新…'
    : preparing ? '正在准备更新…'
    : failed || unavailable ? '重试'
    : action.label
  const primaryCommand = manualReady ? 'quit' : action.command

  if (!blocked) {
    return (
      <div className="bg-background text-foreground desktop-drag-region border-border/70 relative flex h-full flex-col items-center justify-center overflow-hidden border px-6 select-none">
        <section className="flex w-full max-w-[260px] flex-col items-center gap-3.5 text-center" aria-labelledby="startup-title">
          <LaunchMark className="launch-indicator size-14" />
          <div className="space-y-1" aria-live="polite">
            <h1 className="text-base font-semibold tracking-tight">{BRAND_NAME}</h1>
            <p id="startup-title" className="text-muted-foreground text-xs">{title}</p>
          </div>
          <div className="bg-muted h-1 w-36 overflow-hidden rounded-full" role="progressbar" aria-label={title}>
            <div className="startup-progress-bar bg-(--launch-accent) h-full w-1/2 rounded-full" />
          </div>
        </section>
        {shell?.version && (
          <span className="text-muted-foreground/65 absolute bottom-2.5 text-[11px] tabular-nums">v{shell.version}</span>
        )}
      </div>
    )
  }

  return (
    <div className="bg-background text-foreground border-border/70 flex h-full flex-col overflow-hidden border">
      <header className="desktop-drag-region border-border/50 flex h-9 shrink-0 items-center justify-between border-b px-4 select-none">
        <div className="flex items-center gap-2">
          <img src={compactMark} alt="" draggable={false} className="size-4 shrink-0" />
          <span className="text-muted-foreground text-xs font-medium">{BRAND_NAME}</span>
        </div>
        {shell?.version && (
          <span className="text-muted-foreground/70 text-[11px] tabular-nums">v{shell.version}</span>
        )}
      </header>
      <main className="flex min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <section className="m-auto flex w-full max-w-sm flex-col items-center gap-4 text-center" aria-labelledby="startup-title">
          {!manualReady && <img src={mark} alt="" draggable={false} className="size-12 shrink-0" />}
          <div className="space-y-1.5" aria-live="polite">
            <h1 id="startup-title" className="text-lg font-semibold tracking-tight">{title}</h1>
            <p className="text-muted-foreground text-sm leading-relaxed">{description}</p>
          </div>
          {manualReady && (
            <ol className="bg-muted/50 w-full space-y-2.5 rounded-xl border px-4 py-3 text-left text-xs leading-relaxed">
              <li className="flex items-start gap-2.5">
                <span className="bg-primary/15 text-primary mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold">1</span>
                <span>先点击下方<strong>「退出当前版本」</strong>，避免替换时系统提示应用正在使用。</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="bg-primary/15 text-primary mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold">2</span>
                <span>在已打开的 DMG 安装包窗口中，将 <strong>{BRAND_NAME}</strong> 拖入<strong>「应用程序 (Applications)」</strong>替换旧版本，完成后重新打开即可。</span>
              </li>
            </ol>
          )}
          {!manualReady && update?.release?.notes && (
            <details className="w-full text-left text-sm">
              <summary className="cursor-pointer">更新内容</summary>
              <p className="text-muted-foreground mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-words">{update.release.notes}</p>
            </details>
          )}
          {downloading && <Progress className="w-full" value={update.percent ?? null} aria-label="下载进度" />}
          {failed && !unavailable && <p role="alert" className="text-destructive text-sm break-all">{update.message}</p>}
          <Button className="w-full" disabled={primaryBusy} onClick={() => void desktop().shell.execute(primaryCommand)}>
            {primaryBusy && <LoaderCircle aria-hidden className="motion-safe:animate-spin" />}
            {primaryLabel}{downloading && update.percent !== undefined && ` ${update.percent}%`}
          </Button>
          <div className="flex flex-wrap justify-center gap-1">
            {manualReady && (
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void desktop().shell.execute('install-update')}>
                <FolderInput aria-hidden />重新打开安装包
              </Button>
            )}
            {required && failed && version && <Button variant="link" size="sm" onClick={() => void desktop().shell.execute('download-installer')}>手动下载安装包</Button>}
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void desktop().shell.execute('open-logs')}>查看日志</Button>
            {!manualReady && (
              <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={installing} onClick={() => void desktop().shell.execute('quit')}>退出应用</Button>
            )}
          </div>
        </section>
      </main>
    </div>
  )
}
