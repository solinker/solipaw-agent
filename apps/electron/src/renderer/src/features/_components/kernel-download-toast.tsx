import { useEffect, useRef } from 'react'
import type { BrowserKernelState } from '@solipaw/api/desktop'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'
import { useBrowserKernel } from '@/hooks/use-browser-kernel'
import { kernelLabel } from '@solipaw/contracts'
import { errorToast } from '@/hooks/use-error-toast'

const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024)

/**
 * 内置浏览器内核的下载进度，每个大版本一条。指纹编辑里下载别的版本，以及指纹管理、对话和任务用到内置浏览器
 * 而内核还没装好时都会等下载，所以放在工作台上统一显示：下载中一直留着，结束后说一声就绪或失败（失败可以重试）。
 * 登录后和打开对话时的预下载没有人在等（`quiet`），不显示；预下载途中有人要用了，同一次下载从当前进度开始显示。
 * 窗口不在前台时由 main 显示 Dock / 任务栏进度和系统通知。
 */
export function KernelDownloadToast() {
  const { t } = useLocale()
  const { states, prepare } = useBrowserKernel()
  const ids = useRef(new Map<string, string>())
  const previous = useRef(new Map<string, BrowserKernelState['status']>())
  // 就绪/失败每条推送只报一次：切换语言或换 client 时 effect 会带着同一条状态重跑。
  const handled = useRef(new Map<string, BrowserKernelState>())
  useEffect(() => {
    // 重新订阅（端口更换）时第一条又是打开时的状态，不当成变化。
    if (!Object.keys(states).length) previous.current.clear()
    for (const state of Object.values(states)) {
      const { milestone } = state
      const version = kernelLabel(milestone)
      const before = previous.current.get(milestone) ?? null
      previous.current.set(milestone, state.status)
      const id = ids.current.get(milestone)
      // 预下载（没有人在等）不显示；等的人走了，提示也收起，下载在后台继续。
      if ((state.status === 'downloading' || state.status === 'installing') && state.quiet) {
        if (id) {
          toast.close(id)
          ids.current.delete(milestone)
        }
        previous.current.delete(milestone)
        continue
      }
      if (state.status === 'downloading' || state.status === 'installing') {
        const content =
          state.status === 'downloading'
            ? {
                title: t('正在下载 {version} 内核', { version }),
                description: t('{percent}% · {received} / {total} MB', {
                  percent: Math.floor((state.received * 100) / state.total),
                  received: megabytes(state.received),
                  total: megabytes(state.total),
                }),
              }
            : { title: t('正在安装 {version} 内核', { version }), description: t('正在校验和解压，马上就好') }
        if (id) toast.update(id, content)
        else ids.current.set(milestone, toast.add({ ...content, type: 'loading', timeout: 0 }))
        continue
      }
      if (id) {
        toast.close(id)
        ids.current.delete(milestone)
      }
      // 打开页面时已经就绪或失败，不再弹；之后每次推送都是一次下载的结果。
      // 换取下载地址就失败时不经过 downloading，所以失败不看上一个状态：core 开始等一次下载时先推一条 missing，
      // 第一次用到的版本也有上一个状态，失败照样弹。
      const fresh = handled.current.get(milestone) !== state
      handled.current.set(milestone, state)
      if (before === null || !fresh) continue
      if (state.status === 'ready') {
        if (before === 'downloading' || before === 'installing')
          toast.add({ type: 'success', title: t('{version} 内核已就绪', { version }) })
      } else if (state.status === 'failed')
        toast.add({
          ...errorToast,
          // 带重试按钮，在对话页里它是唯一的入口，不自动消失。
          timeout: 0,
          title: t('{version} 内核下载失败', { version }),
          description: t(state.error),
          actionProps: { children: t('重试'), onClick: () => void prepare(milestone) },
        })
    }
  }, [states, t, prepare])
  useEffect(
    () => () => {
      for (const id of ids.current.values()) toast.close(id)
    },
    []
  )
  return null
}
