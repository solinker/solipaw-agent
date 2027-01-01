'use client'

import { NativeSelect, NativeSelectOption } from '@solipaw/ui/components/native-select'
import { Input } from '@solipaw/ui/components/input'
import { useEffect, useRef, type RefObject } from 'react'
import { cn } from '@solipaw/ui/lib/utils'
import { Button } from '@solipaw/ui/components/button'
import { useUiText } from '@solipaw/ui/ui-text'
import {
  mirrorModifierBitmask,
  type MirrorTab,
  type MirrorControl,
  type MirrorInputEvent,
} from '../protocol'

export type MirrorWindowView = Readonly<{
  sourceId: string
  label: string
}>

export type MirrorState = 'syncing' | 'live' | 'unavailable'

const FORWARDED_KEYS = new Set([
  'Backspace',
  'Enter',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Delete',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
])

function modifiersOf(event: {
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}): number {
  return (
    (event.altKey ? mirrorModifierBitmask.alt : 0) |
    (event.ctrlKey ? mirrorModifierBitmask.ctrl : 0) |
    (event.metaKey ? mirrorModifierBitmask.meta : 0) |
    (event.shiftKey ? mirrorModifierBitmask.shift : 0)
  )
}

type MirrorMouseButton = NonNullable<Extract<MirrorInputEvent, { kind: 'mouse' }>['button']>

function buttonOf(button: number): MirrorMouseButton {
  return button === 2 ? 'right' : button === 1 ? 'middle' : 'left'
}

const clampRound = (value: number, max: number) =>
  Math.min(max, Math.max(0, Math.round(value * 10) / 10))

function MirrorTakeoverSurface({
  canvasRef,
  frame,
  onInput,
  onExit,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>
  frame: { width: number; height: number }
  onInput?: ((events: MirrorInputEvent[]) => void) | undefined
  onExit(): void
}) {
  const t = useUiText()
  const surfaceRef = useRef<HTMLDivElement>(null)
  const proxyRef = useRef<HTMLTextAreaElement>(null)
  const composingRef = useRef(false)
  const pressedKeys = useRef(new Set<string>())
  const pressedRef = useRef<MirrorMouseButton | undefined>(undefined)
  const pendingMoveRef = useRef<MirrorInputEvent | undefined>(undefined)
  const moveFrameRef = useRef<number | undefined>(undefined)
  const wheelRef = useRef<
    { x: number; y: number; deltaX: number; deltaY: number; modifiers: number } | undefined
  >(undefined)
  const wheelFrameRef = useRef<number | undefined>(undefined)

  /** 画面坐标换算：按 contain 的实际显示尺寸反推到页面 CSS 像素（letterbox aware）。 */
  const coords = (clientX: number, clientY: number, dragging = false) => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return undefined
    const { width: naturalWidth, height: naturalHeight } = canvas
    if (!naturalWidth || !naturalHeight) return undefined
    const scale = Math.min(rect.width / naturalWidth, rect.height / naturalHeight)
    const displayWidth = naturalWidth * scale
    const displayHeight = naturalHeight * scale
    const offsetX = (rect.width - displayWidth) / 2
    const offsetY = (rect.height - displayHeight) / 2
    const x = (clientX - rect.left - offsetX) / scale
    const y = (clientY - rect.top - offsetY) / scale
    if (!dragging && (x < 0 || x >= naturalWidth || y < 0 || y >= naturalHeight)) return undefined
    return {
      x: clampRound((x * frame.width) / naturalWidth, frame.width - 1),
      y: clampRound((y * frame.height) / naturalHeight, frame.height - 1),
    }
  }

  const send = (events: MirrorInputEvent[]) => {
    if (onInput && events.length) onInput(events)
  }

  const flushMove = () => {
    moveFrameRef.current = undefined
    const pending = pendingMoveRef.current
    pendingMoveRef.current = undefined
    if (pending) send([pending])
  }

  // 滚轮用原生监听（passive:false）才能可靠阻止页面滚动，并按动画帧合并增量。
  useEffect(() => {
    proxyRef.current?.focus({ preventScroll: true })
    const surface = surfaceRef.current
    if (!surface) return
    const onWheel = (event: WheelEvent) => {
      const point = coords(event.clientX, event.clientY)
      if (!point) return
      event.preventDefault()
      const pending = wheelRef.current ?? { ...point, deltaX: 0, deltaY: 0, modifiers: 0 }
      pending.x = point.x
      pending.y = point.y
      pending.deltaX += event.deltaX
      pending.deltaY += event.deltaY
      pending.modifiers = modifiersOf(event)
      wheelRef.current = pending
      if (wheelFrameRef.current === undefined) {
        wheelFrameRef.current = requestAnimationFrame(() => {
          wheelFrameRef.current = undefined
          const ready = wheelRef.current
          wheelRef.current = undefined
          if (ready) send([{ kind: 'wheel', ...ready }])
        })
      }
    }
    surface.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      surface.removeEventListener('wheel', onWheel)
      if (wheelFrameRef.current !== undefined) cancelAnimationFrame(wheelFrameRef.current)
      if (moveFrameRef.current !== undefined) cancelAnimationFrame(moveFrameRef.current)
    }
    // coords/send 每次渲染重建，但只依赖 ref 与稳定的 onInput 契约，挂载一次即可。
  }, [])

  return (
    <div
      ref={surfaceRef}
      data-testid="browser-mirror-surface"
      className="absolute inset-0 cursor-crosshair touch-none"
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (!onInput) return
        event.preventDefault()
        proxyRef.current?.focus()
        const point = coords(event.clientX, event.clientY)
        if (!point) return
        if (event.button > 2 || !event.isPrimary) return
        event.currentTarget.setPointerCapture(event.pointerId)
        pendingMoveRef.current = undefined
        const button = buttonOf(event.button)
        pressedRef.current = button
        send([
          {
            kind: 'mouse',
            type: 'mouseMoved',
            ...point,
            button: 'none',
            buttons: event.buttons,
            modifiers: modifiersOf(event),
          },
          {
            kind: 'mouse',
            type: 'mousePressed',
            ...point,
            button,
            buttons: event.buttons || (button === 'left' ? 1 : button === 'right' ? 2 : 4),
            modifiers: modifiersOf(event),
            clickCount: Math.min(4, Math.max(1, event.detail)),
          },
        ])
      }}
      onPointerCancel={onExit}
      onLostPointerCapture={() => {
        if (pressedRef.current) onExit()
      }}
      onPointerMove={(event) => {
        if (!onInput || !event.isPrimary) return
        const point = coords(event.clientX, event.clientY, !!pressedRef.current)
        if (!point) return
        pendingMoveRef.current = {
          kind: 'mouse',
          type: 'mouseMoved',
          ...point,
          button: pressedRef.current ?? 'none',
          buttons: event.buttons,
          modifiers: modifiersOf(event),
        }
        if (moveFrameRef.current === undefined)
          moveFrameRef.current = requestAnimationFrame(flushMove)
      }}
      onPointerUp={(event) => {
        if (!onInput) return
        if (!pressedRef.current || !event.isPrimary) return
        const point = coords(event.clientX, event.clientY, true)
        const button = pressedRef.current
        pressedRef.current = undefined
        pendingMoveRef.current = undefined
        if (!point) return onExit()
        send([
          {
            kind: 'mouse',
            type: 'mouseReleased',
            ...point,
            button,
            buttons: event.buttons,
            modifiers: modifiersOf(event),
            clickCount: Math.min(4, Math.max(1, event.detail)),
          },
        ])
      }}
    >
      <textarea
        ref={proxyRef}
        defaultValue=""
        aria-label={t('接管操控输入')}
        className="sr-only"
        tabIndex={0}
        onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => {
          const text = event.target.value
          if (text && !composingRef.current) {
            send([{ kind: 'insertText', text }])
            event.target.value = ''
          }
        }}
        onCompositionStart={() => {
          composingRef.current = true
        }}
        onCompositionEnd={(event: React.CompositionEvent<HTMLTextAreaElement>) => {
          composingRef.current = false
          if (event.data) send([{ kind: 'insertText', text: event.data }])
          event.currentTarget.value = ''
        }}
        onPaste={(event) => {
          const text = event.clipboardData.getData('text')
          if (text) {
            event.preventDefault()
            send([{ kind: 'insertText', text }])
          }
        }}
        onBlur={() => {
          for (const key of pressedKeys.current) send([{ kind: 'key', type: 'keyUp', key }])
          pressedKeys.current.clear()
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || composingRef.current) return
          if (event.key === 'Escape') {
            event.preventDefault()
            onExit()
            return
          }
          if (
            !FORWARDED_KEYS.has(event.key) &&
            !((event.ctrlKey || event.metaKey) && /^[azxy]$/i.test(event.key))
          )
            return
          event.preventDefault()
          pressedKeys.current.add(event.key)
          send([{ kind: 'key', type: 'keyDown', key: event.key, modifiers: modifiersOf(event) }])
        }}
        onKeyUp={(event) => {
          if (event.nativeEvent.isComposing || composingRef.current) return
          if (!pressedKeys.current.delete(event.key)) return
          event.preventDefault()
          send([{ kind: 'key', type: 'keyUp', key: event.key, modifiers: modifiersOf(event) }])
        }}
      />
    </div>
  )
}

export function MirrorPanel({
  windows,
  activeId,
  emptyMessage,
  onSelect,
  canvasRef,
  frame,
  state,
  message,
  onRefresh,
  tabs,
  pageId,
  onPage,
  onTakeover,
  onExit,
  pending,
  onInput,
  onControl,
  className,
}: {
  windows: readonly MirrorWindowView[]
  activeId?: string | undefined
  emptyMessage?: string | undefined
  onSelect?: ((sourceId: string) => void) | undefined
  canvasRef?: RefObject<HTMLCanvasElement | null> | undefined
  frame?: { width: number; height: number } | undefined
  state: MirrorState
  message?: string | undefined
  onRefresh?: (() => void) | undefined
  tabs?: MirrorTab[] | undefined
  pageId?: string | undefined
  onPage?: (pageId: string) => void
  onTakeover?: () => void
  onExit?: () => void
  pending?: boolean
  onInput?: ((events: MirrorInputEvent[]) => void) | undefined
  onControl?: ((control: MirrorControl) => void) | undefined
  className?: string | undefined
}) {
  const t = useUiText()
  const takeover = state === 'live' && !!frame && !!onInput && !!onExit
  const toggle = useRef<HTMLButtonElement>(null)
  const exit = () => {
    onExit?.()
    toggle.current?.focus({ preventScroll: true })
  }
  const active = windows.find((item) => item.sourceId === activeId) ?? windows[0]

  const selectedTab = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    selectedTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active?.sourceId, windows.length])

  if (!active) {
    return (
      <section
        data-testid="browser-mirror-panel"
        aria-label={t('浏览器实时画面')}
        className={
          'text-muted-foreground bg-muted/40 flex aspect-[16/10] items-center justify-center rounded-lg px-6 text-center text-sm leading-relaxed ' +
          (className ?? '')
        }
      >
        {emptyMessage ?? t('打开浏览器配置后，实时画面会自动显示在这里。')}
      </section>
    )
  }

  const stateLabel =
    state === 'live' ? t('实时') : state === 'unavailable' ? t('已断开') : t('同步中')

  return (
    <section
      data-testid="browser-mirror-panel"
      aria-label={t('浏览器实时画面')}
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape' || !onExit || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        exit()
      }}
      className={cn('flex h-full min-w-0 flex-col gap-2', className)}
    >
      <div className="bg-muted/35 flex min-w-0 shrink-0 flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5">
        <span
          role="status"
          className={cn(
            'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium',
            state === 'live'
              ? 'bg-success/15 text-success'
              : state === 'unavailable'
                ? 'bg-destructive/15 text-destructive'
                : 'bg-muted text-muted-foreground'
          )}
        >
          <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
          {stateLabel}
        </span>
        {windows.length > 1 ? (
          <div
            className="flex min-w-0 flex-1 gap-1 overflow-x-auto"
            role="tablist"
            aria-label={t('选择窗口')}
          >
            {windows.map((item) => (
              <Button
                key={item.sourceId}
                type="button"
                size="xs"
                variant={item.sourceId === active.sourceId ? 'secondary' : 'ghost'}
                role="tab"
                ref={item.sourceId === active.sourceId ? selectedTab : undefined}
                aria-selected={item.sourceId === active.sourceId}
                className="max-w-40"
                title={item.label}
                data-testid={'browser-mirror-tab-' + item.sourceId}
                onClick={() => onSelect?.(item.sourceId)}
              >
                <span className="truncate">{item.label}</span>
              </Button>
            ))}
          </div>
        ) : (
          <span className="min-w-0 max-w-48 truncate text-xs font-semibold" title={active.label}>
            {active.label}
          </span>
        )}
        {tabs?.length ? (
          <NativeSelect
            className="min-w-0 flex-[1_1_10rem] text-xs"
            size="sm"
            aria-label={t('选择标签页')}
            value={tabs.some((tab) => tab.pageId === pageId) ? pageId : ''}
            onChange={(event) => onPage?.(event.target.value)}
          >
            <NativeSelectOption value="" disabled>
              {t('选择标签页')}
            </NativeSelectOption>
            {tabs.map((tab, index) => (
              <NativeSelectOption key={tab.pageId} value={tab.pageId}>
                {index + 1}. {tab.title || t('无标题标签页')}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        ) : (
          <span className="flex-1" />
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            data-testid="browser-mirror-refresh"
            disabled={!onRefresh}
            onClick={onRefresh}
          >
            {t('重连')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant={takeover || pending ? 'outline' : 'default'}
            data-testid="browser-mirror-takeover"
            aria-pressed={takeover}
            ref={toggle}
            disabled={!takeover && !pending && (state !== 'live' || !frame || !onTakeover)}
            onClick={takeover || pending ? exit : onTakeover}
          >
            {t(pending ? '取消接管' : takeover ? '退出接管' : '接管操控')}
          </Button>
        </div>
      </div>
      {takeover && onControl ? (
        <form
          className="bg-muted/25 flex shrink-0 items-center gap-1 rounded-lg border px-1.5 py-1"
          onSubmit={(event) => {
            event.preventDefault()
            const field = event.currentTarget.elements.namedItem('url') as HTMLInputElement
            onControl({ action: 'navigate', url: field.value.trim() })
          }}
        >
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label={t('后退')}
            onClick={() => onControl({ action: 'back' })}
          >
            ←
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label={t('前进')}
            onClick={() => onControl({ action: 'forward' })}
          >
            →
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label={t('重新加载网页')}
            onClick={() => onControl({ action: 'reload' })}
          >
            ↻
          </Button>
          <Input
            type="url"
            name="url"
            required
            pattern="https?://.+"
            maxLength={4096}
            autoComplete="off"
            className="h-7 min-w-0 flex-1 font-mono text-xs"
            placeholder="https://"
            aria-label={t('网页地址')}
          />
          <Button type="submit" size="xs" variant="secondary">
            {t('前往')}
          </Button>
        </form>
      ) : null}
      {message && frame ? (
        <p role="alert" className="bg-warning/10 text-warning rounded-md px-3 py-1.5 text-xs">
          {message}
        </p>
      ) : null}
      <div
        className={cn(
          'relative aspect-[16/10] min-h-40 w-full overflow-hidden rounded-xl bg-black/90 ring-1 transition-shadow',
          takeover ? 'ring-primary/70 ring-2' : 'ring-border'
        )}
      >
        <canvas
          ref={canvasRef}
          aria-label={active.label}
          hidden={!frame}
          className="absolute inset-0 h-full w-full object-contain"
        />
        {takeover && canvasRef && frame ? (
          <MirrorTakeoverSurface
            canvasRef={canvasRef}
            frame={frame}
            onInput={onInput}
            onExit={exit}
          />
        ) : null}
        {!frame ? (
          <div className="text-muted-foreground absolute inset-0 flex items-center justify-center px-4 text-center text-xs leading-relaxed">
            {message ??
              t(state === 'unavailable' ? '浏览器窗口未运行或已关闭' : '正在同步浏览器实时画面…')}
          </div>
        ) : null}
      </div>
      {takeover ? (
        <p className="text-muted-foreground flex items-center gap-1.5 px-1 text-xs leading-relaxed">
          <span className="bg-primary size-1.5 shrink-0 rounded-full" aria-hidden="true" />
          {t('正在接管：点击、滚动与按键会发送到该窗口；按 Esc 退出接管。')}
        </p>
      ) : null}
    </section>
  )
}
