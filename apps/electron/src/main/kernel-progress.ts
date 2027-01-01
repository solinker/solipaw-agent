import { SHORT_NAME } from '../shared/brand'
import type { CoreToMain } from '../shared/core-protocol'

type KernelState = Extract<CoreToMain, { type: 'kernelState' }>
interface ProgressWindow {
  setProgressBar(progress: number, options?: { mode: 'none' | 'normal' | 'indeterminate' | 'error' | 'paused' }): void
  isFocused(): boolean
}

/**
 * 内置浏览器内核的下载：Dock / 任务栏显示进度；下载结束时窗口不在前台才发系统通知，在前台时页面有 toast。
 * 系统通知不能显示进度，所以只报结果。没有人在等的预下载（`quiet`）既不显示进度也不通知。
 */
export function createKernelProgress(options: { window(): ProgressWindow | undefined; notify(title: string, body: string): void }) {
  let previous: KernelState['status'] | null = null
  return (state: KernelState) => {
    const window = options.window()
    // 预下载不显示；有人等过又不等了，进度条收起来，下载完也不通知。
    if (state.quiet) {
      previous = null
      window?.setProgressBar(-1)
      return
    }
    const before = previous
    previous = state.status
    if (state.status === 'downloading') window?.setProgressBar(state.fraction ?? 0)
    // macOS 没有不确定进度，显示满格；Windows 显示滚动的进度条。
    else if (state.status === 'installing') window?.setProgressBar(1, { mode: 'indeterminate' })
    else window?.setProgressBar(-1)
    if ((before !== 'downloading' && before !== 'installing') || window?.isFocused()) return
    if (state.status === 'ready') options.notify('内置浏览器已就绪', '现在可以在配置管理中启动浏览器窗口。')
    else if (state.status === 'failed') options.notify('内置浏览器下载失败', state.error ?? `请打开 ${SHORT_NAME} 重试。`)
  }
}
