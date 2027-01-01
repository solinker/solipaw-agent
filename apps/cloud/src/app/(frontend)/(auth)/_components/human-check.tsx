'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@solipaw/ui/components/button'
import { useErrorToast } from '@/hooks/use-error-toast'
import { RequestError } from '@/lib/api-client'
import { useLocale } from '@/i18n/locale-provider'
import { cn } from '@solipaw/ui/lib/utils'

/**
 * 人机验证（阿里云验证码 2.0，docs/registration-security.md）。页面打开就初始化验证码，平时不占位置。提交时 `run`
 * 用代码点一下隐藏的触发按钮：验证码在后台（无痕）取得参数后回调，这时才真正发出表单请求，参数随请求交给服务端核验。
 * 服务端判定可疑时回 `HUMAN_CHECK_FAILED`，`send` 返回 false，验证码随即弹出滑块等二次验证，通过后用新参数再发一次。
 * `onDemand`（登录）：平时不加载验证码，直接提交；服务端要求验证时表单调用 `demand`，这时才加载并验证，然后重发。
 */
export interface HumanCheckConfig {
  captcha: { prefix: string; sceneId: string; region: 'cn' | 'sgp' } | null
  unavailable: boolean
}

/** Sends the form with the captcha parameter. Resolves false when the server rejected the captcha. */
export type HumanCheckSend = (captchaVerifyParam?: string) => Promise<boolean>

/** The server judged the captcha suspicious: the captcha asks the visitor to solve a challenge. */
export function isHumanCheckRejection(cause: unknown) {
  return cause instanceof RequestError && cause.code === 'HUMAN_CHECK_FAILED'
}

// Alibaba Cloud requires loading this script from its CDN at run time, never bundled.
const SCRIPT_URL = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js'
const ELEMENT_ID = 'aliyun-captcha-element'
const BUTTON_ID = 'aliyun-captcha-button'
// The captcha's own popup and mask; they outlive a re-initialization unless removed (Alibaba Cloud's React demo).
const POPUP_ID = 'aliyunCaptcha-window-popup'
const MASK_ID = 'aliyunCaptcha-mask'
/** Alibaba Cloud asks for at least 2 s between initialization and the first check, so it can observe the page. */
const MIN_INIT_GAP_MS = 2_000
/** A submission that has neither a callback nor a visible challenge after this long is released as a timeout. */
const WAIT_LIMIT_MS = 15_000

interface CaptchaResult {
  captchaResult: boolean
  bizResult?: boolean
}
interface CaptchaWindow extends Window {
  AliyunCaptchaConfig?: { region: string; prefix: string }
  initAliyunCaptcha?: (options: {
    SceneId: string
    prefix: string
    mode: 'popup'
    element: string
    button: string
    captchaVerifyCallback(captchaVerifyParam: string): Promise<CaptchaResult>
    onBizResultCallback(bizResult: boolean): void
    getInstance(instance: unknown): void
    slideStyle: { width: number; height: number }
    language: 'cn' | 'en'
    onError(error: unknown): void
  }) => void
}

let scriptLoad: Promise<void> | null = null
function loadCaptchaScript(region: string, prefix: string): Promise<void> {
  const captchaWindow = window as CaptchaWindow
  if (captchaWindow.initAliyunCaptcha) return Promise.resolve()
  // Read by the script when it loads.
  captchaWindow.AliyunCaptchaConfig = { region, prefix }
  scriptLoad ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT_URL
    script.async = true
    script.onload = () => (captchaWindow.initAliyunCaptcha ? resolve() : reject(new Error('captcha script')))
    script.onerror = () => {
      script.remove()
      reject(new Error('captcha script'))
    }
    document.head.append(script)
  }).catch((error: unknown) => {
    // The next attempt loads it again.
    scriptLoad = null
    throw error
  })
  return scriptLoad
}

function challengeVisible() {
  const popup = document.getElementById(POPUP_ID)
  return Boolean(popup && popup.getClientRects().length && getComputedStyle(popup).visibility !== 'hidden')
}

export function useHumanCheck({
  config,
  onDemand = false,
  unavailableMessage = '人机验证服务暂时不可用，请稍后重试',
  className,
}: {
  config: HumanCheckConfig | undefined
  /** Load nothing and submit without a captcha until the server asks for one (`demand`). */
  onDemand?: boolean
  unavailableMessage?: string
  className?: string
}): {
  /** Verification cannot run on this page; the form must not submit. */
  blocked: boolean
  /** A submission is waiting for the captcha. */
  waiting: boolean
  /** Calls `send` with a captcha parameter once the captcha has one; without verification, at once. */
  run: (send: HumanCheckSend) => void
  /**
   * The server asked for verification: from now on every submission carries a captcha, starting with this `send`.
   * False when this page cannot verify.
   */
  demand: (send: HumanCheckSend) => boolean
  element: ReactNode
} {
  const { locale, t } = useLocale()
  const [required, setRequired] = useState(!onDemand)
  const captcha = config?.captcha ?? null
  const unavailable = required && Boolean(config?.unavailable)
  const active = required && captcha !== null
  const [waiting, setWaiting] = useState(false)
  const [failure, setFailure] = useState<'network' | 'timeout' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const pending = useRef<HumanCheckSend | null>(null)
  const initializedAt = useRef<number | null>(null)
  const scriptFailed = useRef(false)
  const clickQueued = useRef(false)
  const clickTimer = useRef<number | undefined>(undefined)
  const waitTimer = useRef<number | undefined>(undefined)
  const button = useRef<HTMLButtonElement | null>(null)
  useEffect(
    () => () => {
      window.clearTimeout(clickTimer.current)
      window.clearTimeout(waitTimer.current)
    },
    []
  )

  const release = useCallback((next: 'network' | 'timeout') => {
    pending.current = null
    clickQueued.current = false
    window.clearTimeout(clickTimer.current)
    window.clearTimeout(waitTimer.current)
    setWaiting(false)
    setFailure(next)
  }, [])
  const click = useCallback(() => {
    const at = initializedAt.current
    if (at === null) {
      clickQueued.current = true
      return
    }
    clickQueued.current = false
    window.clearTimeout(clickTimer.current)
    clickTimer.current = window.setTimeout(() => button.current?.click(), Math.max(0, at + MIN_INIT_GAP_MS - Date.now()))
  }, [])
  const verify = useCallback(async (captchaVerifyParam: string): Promise<CaptchaResult> => {
    const send = pending.current
    window.clearTimeout(waitTimer.current)
    setWaiting(false)
    if (!send) return { captchaResult: true, bizResult: false }
    let accepted = true
    try {
      accepted = await send(captchaVerifyParam)
    } catch {
      // The form reports its own failures; only a rejected captcha asks for a challenge.
    }
    // A rejected captcha keeps the submission: the challenge that follows calls back with a new parameter.
    if (accepted && pending.current === send) pending.current = null
    return { captchaResult: accepted, bizResult: accepted }
  }, [])
  const start = useCallback(
    (send: HumanCheckSend) => {
      pending.current = send
      setFailure(null)
      setWaiting(true)
      window.clearTimeout(waitTimer.current)
      waitTimer.current = window.setTimeout(() => {
        // A visible challenge has the visitor's attention: stop spinning, keep the submission for its callback.
        if (challengeVisible()) setWaiting(false)
        else release('timeout')
      }, WAIT_LIMIT_MS)
      if (scriptFailed.current) {
        scriptFailed.current = false
        setAttempt((value) => value + 1)
      }
      click()
    },
    [click, release]
  )

  const prefix = captcha?.prefix
  const sceneId = captcha?.sceneId
  const region = captcha?.region
  useEffect(() => {
    if (!active || !prefix || !sceneId || !region) return
    let live = true
    initializedAt.current = null
    // The captcha binds to these nodes once, so they live outside React: wherever the form renders `element`, and
    // however often, the trigger stays the same. Outside the form, the popup is not clipped by the card around it.
    const host = document.createElement('div')
    host.id = ELEMENT_ID
    const trigger = document.createElement('button')
    trigger.id = BUTTON_ID
    trigger.type = 'button'
    trigger.hidden = true
    trigger.tabIndex = -1
    trigger.setAttribute('aria-hidden', 'true')
    document.body.append(host, trigger)
    button.current = trigger
    loadCaptchaScript(region, prefix).then(
      () => {
        if (!live) return
        ;(window as CaptchaWindow).initAliyunCaptcha!({
          SceneId: sceneId,
          prefix,
          mode: 'popup',
          element: `#${ELEMENT_ID}`,
          button: `#${BUTTON_ID}`,
          captchaVerifyCallback: verify,
          onBizResultCallback: () => {},
          getInstance: () => {},
          // The narrowest the captcha allows, so it fits a 320px phone.
          slideStyle: { width: 320, height: 40 },
          language: locale === 'zh-CN' ? 'cn' : 'en',
          // A failed initialization still calls back; the server then rejects it and the captcha retries.
          onError: () => {},
        })
        initializedAt.current = Date.now()
        if (clickQueued.current) click()
      },
      () => {
        if (!live) return
        scriptFailed.current = true
        if (pending.current) release('network')
        else setFailure('network')
      }
    )
    return () => {
      live = false
      initializedAt.current = null
      button.current = null
      host.remove()
      trigger.remove()
      document.getElementById(MASK_ID)?.remove()
      document.getElementById(POPUP_ID)?.remove()
    }
  }, [active, prefix, sceneId, region, locale, attempt, verify, click, release])

  const run = useCallback(
    (send: HumanCheckSend) => {
      if (!active) return void send(undefined)
      start(send)
    },
    [active, start]
  )
  const demand = useCallback(
    (send: HumanCheckSend) => {
      if (!captcha) return false
      setRequired(true)
      start(send)
      return true
    },
    [captcha, start]
  )

  useErrorToast(unavailable ? unavailableMessage
    : failure === 'network' ? '无法连接验证服务，请检查网络后重试'
    : failure === 'timeout' ? '验证已超时，请重新验证' : '')
  const element = unavailable ? (
    <div role="status" className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-sm">
      <span>{t(unavailableMessage)}</span>
      <Button type="button" size="sm" variant="link" onClick={() => window.location.reload()}>
        {t('刷新页面重试')}
      </Button>
    </div>
  ) : active ? (
    <div role="group" aria-label={t('人机验证')} data-collapsed className={cn('w-full min-w-0', className)} />
  ) : null
  return { blocked: unavailable, waiting, run, demand, element }
}
