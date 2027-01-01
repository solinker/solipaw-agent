import { useEffect, useRef, useState } from 'react'
import type {
  MirrorCommand,
  MirrorControl,
  MirrorInputEvent,
  MirrorTab,
} from '@solipaw/api/desktop'
import type { MirrorState } from '@solipaw/browser-mirror/components/mirror-panel'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from '@/providers/desktop-provider'

type View = {
  state: MirrorState
  sessionId?: string
  frame?: { width: number; height: number }
  pageId?: string
  tabs?: MirrorTab[]
  message?: string
  pending?: boolean
  onTakeover?: () => void
  onExit?: () => void
  onInput?: (events: MirrorInputEvent[]) => void
  onControl?: (control: MirrorControl) => void
}

function decodeFrame(data: string) {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
}

const syncing: View = { state: 'syncing' }
const disconnected = '实时画面已断开，请重新连接。'

/** 组件按配置 ID 挂载。每次切页/重连创建独立闭包，旧回调不能读取新目标。 */
export function useBrowserMirror(id: string, preview: boolean, initialPage?: string) {
  const { t } = useLocale()
  const { client, generation } = useCore()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pinned = useRef(initialPage)
  const [request, select] = useState<{ pageId?: string }>({})
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || !document.hidden)
  const [snapshot, setSnapshot] = useState<{
    request: typeof request
    generation: number
    client: typeof client
    view: View
  }>()
  useEffect(() => {
    const hide = () => {
      setSnapshot(undefined)
      setVisible(false)
    }
    const update = () => (document.hidden ? hide() : setVisible(true))
    document.addEventListener('visibilitychange', update)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', update)
    }
  }, [])

  useEffect(() => {
    if (!client || !visible) return
    const api = client.browsers
    const abort = new AbortController()
    const { signal } = abort
    let frame: View['frame']
    let state: MirrorState = 'syncing'
    let sessionId: string | undefined
    let pageId = request.pageId ?? pinned.current
    let tabs: MirrorTab[] = []
    let lease: { takeoverId: string; sequence: number } | undefined
    let pending = false
    let attempt = 0
    let seq = 0
    let warning = ''
    const publish = (view: View) => {
      if (!signal.aborted) setSnapshot({ request, generation, client, view })
    }
    const release = (takeoverId: string) => {
      const ticket = attempt
      void api.mirrorRelease({ takeoverId }).catch(() => {
        if (ticket !== attempt || signal.aborted || lease) return
        publish({ state: 'unavailable', message: disconnected })
        stop()
      })
    }
    const revoke = () => {
      attempt++
      pending = false
      if (lease) release(lease.takeoverId)
      lease = undefined
    }
    const invalidate = () => {
      revoke()
      sessionId = undefined
    }
    const exit = (message = '') => {
      revoke()
      warning = message
      render()
    }
    const begin = async (expected: string | undefined) => {
      if (expected !== sessionId || !sessionId || !frame || pending || lease || signal.aborted)
        return
      pending = true
      warning = ''
      const ticket = ++attempt
      render()
      try {
        const { takeoverId } = await api.mirrorTakeover({ sessionId })
        if (ticket !== attempt || signal.aborted) {
          if (takeoverId) release(takeoverId)
          return
        }
        if (!takeoverId) return exit('此标签页已被接管或画面已失效。')
        lease = { takeoverId, sequence: 0 }
        pending = false
        render()
      } catch {
        if (ticket === attempt)
          exit('接管失败，请重试。')
      }
    }
    function render() {
      const current = lease
      const expected = sessionId
      const send = (command: MirrorCommand['command']) => {
        if (!current || current !== lease || signal.aborted || !frame) return
        const failed = () => {
          if (current === lease) exit('操作未完成，已退出接管。')
        }
        void api
          .mirrorCommand({ takeoverId: current.takeoverId, sequence: ++current.sequence, command })
          .then(({ ok }) => {
            if (!ok) failed()
          }, failed)
      }
      publish({
        state,
        tabs,
        pending,
        ...(pageId && { pageId }),
        ...(warning && { message: warning }),
        ...(frame && { frame }),
        ...(state === 'live' && sessionId && !lease && !pending && { sessionId }),
        ...(!preview && state === 'live' && { onTakeover: () => begin(expected) }),
        ...((current || pending) && { onExit: () => exit() }),
        ...(current && {
          onInput: (events: MirrorInputEvent[]) => send({ action: 'input', events }),
          onControl: send,
        }),
      })
    }
    const blur = () => {
      if (lease || pending) exit()
    }
    window.addEventListener('blur', blur)
    let timeout: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      clearTimeout(timeout)
      invalidate()
      abort.abort()
    }
    const keepAlive = () => {
      clearTimeout(timeout)
      timeout = setTimeout(() => {
        invalidate()
        state = 'unavailable'
        warning = disconnected
        render()
        stop()
      }, 10000)
    }
    const stopIfHidden = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange', stopIfHidden)
    window.addEventListener('pagehide', stop)
    keepAlive()
    void (async () => {
      try {
        const input = { id, ...(pageId && { pageId }) }
        const stream = preview ? await api.mirrorPreview(input, { signal }) : await api.mirrorWatch(input, { signal })
        for await (const event of stream) {
          if (signal.aborted) return
          if (event.sourceId !== id) throw new Error('镜像来源不匹配')
          if (event.type === 'heartbeat') {
            if (event.sessionId === sessionId) keepAlive()
            continue
          }
          if (event.type === 'tabs') {
            // 同屏跟随新打开的标签页；放大模式保留显式选择。
            if (preview && pageId && event.tabs.length && (
              !event.tabs.some(tab => tab.pageId === pageId) ||
              (tabs.length && event.tabs.some(tab => !tabs.some(old => old.pageId === tab.pageId)))
            )) {
              pinned.current = undefined
              select({})
              return
            }
            tabs = event.tabs
            render()
            continue
          }
          if (event.type === 'unavailable') {
            invalidate()
            if (event.reason === 'no-page') pinned.current = undefined
            state = event.reason === 'refreshing' ? 'syncing' : 'unavailable'
            warning =
              event.reason === 'refreshing' ? '正在恢复实时画面…'
                : event.reason === 'capture-failed' ? '实时画面已断开，请重新连接。'
                  : event.reason === 'no-page' ? '标签页已关闭，请重新选择。'
                    : '浏览器窗口未运行或已关闭。'
            render()
            continue
          }
          if (event.seq <= seq) continue
          seq = event.seq
          if (event.sessionId !== sessionId) {
            invalidate()
            sessionId = event.sessionId
            pageId = event.pageId
            pinned.current = pageId
          }
          let painted = false
          try {
            const bitmap = await decodeFrame(event.data)
            try {
              const canvas = canvasRef.current
              const context = canvas?.getContext('2d', { alpha: false })
              if (!signal.aborted && canvas && context) {
                if (canvas.width !== bitmap.width) canvas.width = bitmap.width
                if (canvas.height !== bitmap.height) canvas.height = bitmap.height
                context.drawImage(bitmap, 0, 0)
                painted = true
              }
            } finally {
              bitmap.close()
            }
          } catch {
            // A damaged frame leaves the last image intact. Acknowledge it so a new frame can arrive.
          }
          if (signal.aborted) return
          await api.mirrorFrameAck({ sessionId: event.sessionId, seq: event.seq, painted }, { signal })
          if (signal.aborted || !painted) continue
          keepAlive()
          if (state !== 'live' || frame?.width !== event.width || frame.height !== event.height) {
            state = 'live'
            warning = ''
            frame = { width: event.width, height: event.height }
            render()
          }
        }
        if (!warning) warning = disconnected
      } catch {
        warning = disconnected
      } finally {
        clearTimeout(timeout)
        invalidate()
        state = 'unavailable'
        render()
        abort.abort()
      }
    })()
    return () => {
      window.removeEventListener('blur', blur)
      window.removeEventListener('pagehide', stop)
      document.removeEventListener('visibilitychange', stopIfHidden)
      stop()
    }
  }, [id, client, generation, request, visible, preview])

  const view =
    visible &&
    snapshot?.request === request &&
    snapshot.client === client &&
    snapshot.generation === generation
      ? snapshot.view
      : syncing
  return {
    ...view,
    canvasRef,
    message: view.message ? t(view.message) : undefined,
    onPage: (pageId: string) => select({ pageId }),
    onRefresh: () => select({}),
  }
}
