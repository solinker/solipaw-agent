import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleArrowUpIcon, LoaderCircle, RotateCwIcon } from 'lucide-react'
import { desktopUpdateAction, type UpdateState } from '@solipaw/api/desktop/bridge'
import { Button } from '@solipaw/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { Progress, ProgressLabel, ProgressValue } from '@solipaw/ui/components/progress'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'
import { useDesktop } from './desktop-provider'

const UpdateContext = createContext<() => void>(() => undefined)
export const useUpdateDetails = () => useContext(UpdateContext)

/** Single dialog for the shell. Defer automatic presentation until the current work is idle. */
export function DesktopUpdateProvider({ children }: { children: ReactNode }) {
  const { shell } = useDesktop()
  const { t } = useLocale()
  const update = shell?.update
  const [open, setOpen] = useState(false)
  const shown = useRef<string | null>(null)
  const draining = update?.gate?.status === 'draining'
  useEffect(() => {
    if (!updatePending(update) || update.gate) {
      setOpen(false)
      return
    }
    if (update.status !== 'downloaded') return
    const version = update.release.version
    const key = 'solipaw.desktop-update.shown'
    // Manually opening details while busy counts as seeing this version, too.
    if (open) {
      shown.current = version
      try { sessionStorage.setItem(key, version) } catch { /* Memory only. */ }
      return
    }
    if (update.activeBrowsers) return
    const show = () => {
      if (document.visibilityState !== 'visible' || shown.current === version) return
      if (document.querySelector('[role="dialog"]:not([data-testid="update-dialog"])')) return
      shown.current = version
      try {
        if (sessionStorage.getItem(key) === version) return
      } catch { /* The in-memory reminder still works without storage. */ }
      setOpen(true)
    }
    show()
    if (shown.current === version) return
    const cleanup = () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', check)
    }
    const check = () => {
      show()
      if (shown.current === version) cleanup()
    }
    const observer = new MutationObserver(check)
    observer.observe(document.body, { childList: true, subtree: true })
    document.addEventListener('visibilitychange', check)
    return cleanup
  }, [update, open])
  return (
    <UpdateContext.Provider value={() => setOpen(true)}>
      {draining && <div role="status" className="bg-muted px-4 py-2 text-center text-sm">
        {t('需要更新客户端。当前浏览器关闭后将进入更新页面。')}
      </div>}
      {children}
      {!update?.gate && <UpdateDialog open={open} onOpenChange={setOpen} />}
    </UpdateContext.Provider>
  )
}

/** 有新版本要处理：可以下载安装、正在下载或已下载待重启。侧边栏的头像和“检查更新”据此带提示点。 */
export function updatePending(update: UpdateState | undefined): update is UpdateState & { release: NonNullable<UpdateState['release']> } {
  return Boolean(update?.release) && (update?.status === 'available' || update?.status === 'downloading' || update?.status === 'downloaded')
}

/**
 * 账户菜单里的“检查更新”（只在桌面端出现）。右侧显示状态：当前版本；有新版本时带提示点和版本号；下载中是进度条和百分比；
 * 手动检查时显示“正在检查…”，结束后显示“已是最新版本”或“检查失败”（菜单关闭后复原）。
 * 有新版本时点击打开更新详情（`onOpenDetails`），否则立即检查一次。
 */
export function UpdateMenuItem({ className, onOpenDetails }: { className?: string; onOpenDetails(): void }) {
  const { t } = useLocale()
  const { bridge, shell } = useDesktop()
  const [manual, setManual] = useState<'waiting' | 'latest' | 'error' | null>(null)
  const sawChecking = useRef(false)
  const status = shell?.update.status
  useEffect(() => {
    if (manual !== 'waiting') return
    if (status === 'checking') sawChecking.current = true
    else if (status === 'error') setManual('error')
    else if (status === 'current' || (status === 'idle' && sawChecking.current)) setManual('latest')
    else if (status && status !== 'idle') setManual(null)
  }, [manual, status])
  if (!bridge || !shell) return null
  const { update } = shell
  const pending = updatePending(update)
  const percent = Math.round(update.percent ?? 0)
  const checking = desktopUpdateAction(update).busy && !pending
  const check = () => {
    sawChecking.current = false
    setManual('waiting')
    void bridge.shell.execute('check-updates')
  }
  return (
    <Button variant="ghost" disabled={checking || Boolean(update.gate)} className={cn(className, 'flex-wrap gap-y-1')} data-testid="update-menu-item"
      aria-busy={checking || undefined} onClick={() => (pending ? onOpenDetails() : checking ? undefined : check())}>
      <CircleArrowUpIcon aria-hidden="true" />
      <span>{t('检查更新')}</span>
      <span className="text-muted-foreground ml-auto flex items-center gap-1.5 text-xs font-normal" data-testid="update-status">
        {update.status === 'downloading' && pending ? (
          <>
            <span className="bg-primary size-1.5 rounded-full" aria-hidden="true" />
            <span className="bg-muted relative h-1 w-16 overflow-hidden rounded-full" aria-hidden="true">
              <span className="bg-primary absolute inset-y-0 left-0 rounded-full transition-[width] duration-300" style={{ width: `${percent}%` }} />
            </span>
            <span className="tabular-nums">{percent}%</span>
          </>
        ) : pending ? (
          <span className="text-primary flex items-center gap-1.5">
            <span className="bg-primary size-1.5 rounded-full" aria-hidden="true" />
            {t(update.status === 'downloaded' ? '{version} 可安装' : '新版本 {version}', { version: update.release.version })}
          </span>
        ) : checking ? (
          <><LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />{t('正在检查…')}</>
        ) : manual === 'latest' ? (
          t('已是最新版本')
        ) : manual === 'error' ? (
          <span className="text-destructive">{t('检查失败')}</span>
        ) : (
          `v${shell.version}`
        )}
      </span>
    </Button>
  )
}

/**
 * 更新详情：版本、日期、更新说明与主操作（立即更新：macOS 手动安装方式下载安装包；立即安装：询问后退出安装）。下载中只显示进度，
 * 下载完成时这里直接变成可安装，不用重新打开。
 */
export function UpdateDialog({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  const { t, locale } = useLocale()
  const { bridge, shell } = useDesktop()
  const update = shell?.update
  // 安装、或更新状态变回无新版本（例如下载失败）时关掉，避免留下一个空弹窗。
  const visible = open && Boolean(bridge && shell) && updatePending(update)
  if (!bridge || !shell || !updatePending(update)) return null
  const { release } = update
  const percent = Math.round(update.percent ?? 0)
  const date = release.date && !Number.isNaN(Date.parse(release.date))
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(release.date))
    : null
  return (
    <Dialog open={visible} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-md" data-testid="update-dialog">
        <DialogHeader className="gap-1 px-5 pt-5 pb-3">
          <DialogTitle>{t('新版本 {version}', { version: release.version })}</DialogTitle>
          <DialogDescription className="text-xs">
            {[t('当前 {version}', { version: shell.version }), date && t('发布于 {date}', { date })].filter(Boolean).join(' · ')}
          </DialogDescription>
        </DialogHeader>
        <div className="border-t px-5 py-3">
          <p className="text-muted-foreground mb-1.5 text-xs font-medium">{t('更新内容')}</p>
          {release.notes ? (
            <ScrollArea className="max-h-64" contentClassName="pr-2">
              <div className="text-sm leading-relaxed whitespace-pre-wrap" data-testid="update-notes">{release.notes}</div>
            </ScrollArea>
          ) : (
            <p className="text-muted-foreground text-sm">{t('这个版本没有附更新说明。')}</p>
          )}
        </div>
        <DialogFooter className="mx-0 mb-0 flex-col items-stretch gap-3 sm:flex-col sm:items-stretch">
          {update.status === 'downloading' ? (
            <Progress value={percent} aria-label={t('下载进度')} className="gap-1.5">
              <ProgressLabel className="text-muted-foreground text-xs font-normal">{t('正在后台下载，完成后可以安装')}</ProgressLabel>
              <ProgressValue className="text-xs" />
            </Progress>
          ) : (
            <>
              <p className="text-muted-foreground text-xs">
                {update.status === 'available' ? t('点“立即更新”下载安装包，下载完成后会询问是否安装。')
                  : update.activeBrowsers ? t('当前有 {count} 个浏览器，安装前将询问是否关闭。', { count: update.activeBrowsers })
                  : update.manualInstall ? t('将打开安装包并退出应用。请将新版本拖入“应用程序”文件夹。')
                  : t('安装完成后将自动重启客户端。')}
              </p>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>{t('稍后')}</Button>
                <Button size="sm" onClick={() => { onOpenChange(false); void bridge.shell.execute('install-update') }}>
                  {t(update.status === 'available' ? '立即更新' : update.manualInstall ? '打开安装包并退出' : '立即安装')}
                </Button>
              </div>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * 顶栏右端的更新提示（Windows / Linux）：平时不出现；有新版本时是“新版本 x”，下载中是进度环和百分比，下载完变成
 * “重启更新”。点开是更新详情（`UpdateDialog`）。账户菜单里的“检查更新”仍是手动入口。
 */
export function UpdateChip() {
  const { t } = useLocale()
  const { bridge, shell } = useDesktop()
  const openDetails = useUpdateDetails()
  if (!bridge || !shell || shell.update.gate || !updatePending(shell.update)) return null
  const { update } = shell
  const percent = Math.round(update.percent ?? 0)
  return (
    <>
      <Button variant="ghost" size="sm" data-testid="update-button" onClick={openDetails}
        className="bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary h-7 shrink-0 gap-1.5 rounded-full px-2.5 text-xs">
        {update.status === 'downloading' ? (
          <>
            <span aria-hidden="true" className="size-3 rounded-full" style={{ background: `conic-gradient(currentColor ${percent * 3.6}deg, color-mix(in oklab, currentColor 25%, transparent) 0)` }} />
            <span className="tabular-nums">{t('下载中 {percent}%', { percent })}</span>
          </>
        ) : update.status === 'downloaded' ? (
          <><RotateCwIcon aria-hidden="true" className="size-3.5" />{t(update.manualInstall ? '安装更新' : '重启更新')}</>
        ) : (
          <><CircleArrowUpIcon aria-hidden="true" className="size-3.5" />{t('新版本 {version}', { version: update.release.version })}</>
        )}
      </Button>
    </>
  )
}
