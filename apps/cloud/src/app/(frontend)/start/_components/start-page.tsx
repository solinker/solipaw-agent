'use client'

import { ErrorToast } from '@/hooks/use-error-toast'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { CheckIcon, CopyIcon, RefreshCwIcon } from 'lucide-react'
import { isFirefoxKernel, parseStartPageHash, type StartPageInfo } from '@solipaw/contracts'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@solipaw/ui/components/card'
import { Skeleton } from '@solipaw/ui/components/skeleton'
import { Spinner } from '@solipaw/ui/components/spinner'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'
import { AuthWindowBar } from '../../_components/auth-window-bar'
import { languageCheck, timezoneCheck, utcOffset, webrtcCheck, type Check, type CheckState, type Message } from '../_lib/start-checks'
import {
  ExitLookupError,
  lookupExit,
  readFingerprint,
  webrtcAddresses,
  type BrowserFingerprint,
  type ExitInfo,
} from '../_lib/start-probe'
import { BRAND_NAME } from '@/lib/brand'

type ExitState = { status: 'checking' } | { status: 'ok'; exit: ExitInfo } | { status: 'failed'; reason: string }
const checkNames = ['时区', '首选语言', 'WebRTC']
const regionFields: Record<string, string> = { timezone: '时区', languages: '语言', geolocation: '地理位置' }

function useRegionName() {
  const { locale } = useLocale()
  return useCallback((code?: string) => {
    if (!code) return ''
    try {
      return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code
    } catch {
      return code
    }
  }, [locale])
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const { t } = useLocale()
  const [copied, setCopied] = useState(false)
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={copied ? t('已复制') : t('复制{label}', { label })}
      title={copied ? t('已复制') : t('复制{label}', { label })}
      onClick={() => void navigator.clipboard.writeText(value).then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1200)
      }, () => undefined)}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  )
}

type Row = { label: string; value?: ReactNode; copy?: string; mono?: boolean }
function Rows({ rows, columns = 1 }: { rows: Row[]; columns?: 1 | 2 }) {
  const { t } = useLocale()
  return (
    <dl className={cn('grid text-sm', columns === 2 && 'md:grid-cols-2 md:gap-x-8')}>
      {rows.map((row) => {
        const empty = row.value === undefined || row.value === null || row.value === ''
        return (
          <div key={row.label} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 border-b py-2 last:border-b-0 md:[&:nth-last-child(2):nth-child(odd)]:border-b-0">
            <dt className="text-muted-foreground">{t(row.label)}</dt>
            <dd className="flex min-w-0 items-start gap-1.5">
              <span className={cn('min-w-0 break-words', row.mono && 'font-mono text-xs leading-5', empty && 'text-muted-foreground')}>
                {empty ? '—' : row.value}
              </span>
              {row.copy && !empty ? <CopyButton value={row.copy} label={t(row.label)} /> : null}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

const stateStyles: Record<CheckState, string> = {
  ok: 'border-success/30 text-success',
  warn: 'border-warning/30 text-warning',
  bad: 'border-destructive/30 bg-destructive-muted text-destructive',
  unknown: 'text-muted-foreground',
}
function StateBadge({ state, children }: { state: CheckState | 'checking'; children: ReactNode }) {
  return (
    <Badge variant="outline" className={cn(state === 'checking' ? 'text-muted-foreground' : stateStyles[state])}>
      {state === 'checking' ? <Spinner data-icon="inline-start" /> : null}
      {children}
    </Badge>
  )
}

function LocalClock({ timeZone }: { timeZone: string }) {
  const { locale } = useLocale()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <span className="tabular-nums">{now.toLocaleString(locale, { hour12: false, timeZone })}</span>
}

export function StartPage() {
  const { t, locale } = useLocale()
  const regionName = useRegionName()
  const [info, setInfo] = useState<StartPageInfo | null | undefined>(undefined)
  const [fingerprint, setFingerprint] = useState<BrowserFingerprint | null>(null)
  const [exit, setExit] = useState<ExitState>({ status: 'checking' })
  const [checks, setChecks] = useState<Check[] | null>(null)
  const running = useRef<AbortController | null>(null)

  useEffect(() => {
    const read = () => setInfo(parseStartPageHash(window.location.hash))
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  useEffect(() => {
    if (info?.name) document.title = `${info.name} · ${BRAND_NAME}`
  }, [info])
  useEffect(() => {
    void readFingerprint().then(setFingerprint)
  }, [])

  const check = useCallback(async () => {
    running.current?.abort()
    const abort = new AbortController()
    running.current = abort
    setExit({ status: 'checking' })
    setChecks(null)
    const addresses = webrtcAddresses()
    let found: ExitInfo | null = null
    try {
      found = await lookupExit(abort.signal)
      if (abort.signal.aborted) return
      setExit({ status: 'ok', exit: found })
    } catch (error) {
      if (abort.signal.aborted) return
      setExit({ status: 'failed', reason: error instanceof ExitLookupError ? error.message : String(error) })
    }
    const leaked = await addresses
    if (abort.signal.aborted) return
    const languages = [...navigator.languages]
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
    setChecks([timezoneCheck(timezone, found), languageCheck(languages, found), webrtcCheck(leaked, found)])
  }, [])
  useEffect(() => {
    void check()
    return () => running.current?.abort()
  }, [check])

  /** 国家和地区码换成当前界面语言的名称再填进文案。 */
  const message = (detail?: Message) => {
    if (!detail) return ''
    const values = { ...detail.values }
    for (const key of ['country', 'region'] as const) if (values[key]) values[key] = regionName(values[key])
    return t(detail.key, values)
  }

  const exitInfo = exit.status === 'ok' ? exit.exit : null
  // 省和城市同名（东京、新加坡）时只写一次。
  const place = exitInfo ? [...new Set([regionName(exitInfo.country), exitInfo.region, exitInfo.city].filter(Boolean))].join(' · ') : ''
  const coordinates = exitInfo?.latitude !== undefined && exitInfo.longitude !== undefined
    ? `${exitInfo.latitude.toFixed(3)}, ${exitInfo.longitude.toFixed(3)}` : ''
  const exitMeta = exitInfo ? [
    { label: '运营商', value: exitInfo.org },
    { label: '时区', value: exitInfo.timezone && `${exitInfo.timezone}（${utcOffset(exitInfo.timezone)}）` },
    { label: '邮编', value: exitInfo.postal },
    { label: '坐标', value: coordinates },
    { label: '查询渠道', value: exitInfo.source },
  ].filter((item) => item.value) : []

  return (
    <div className="bg-background flex min-h-dvh flex-col">
      <AuthWindowBar className="border-b" />
      <main className="p-4 sm:p-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              {info === undefined ? <Skeleton className="h-8 w-48" /> : (
                <h1 className="truncate text-2xl font-semibold">{info?.name ?? t('浏览器启动页')}</h1>
              )}
              <p className="text-muted-foreground mt-1 text-sm">
                {info
                  ? t('启动于 {time}', { time: new Date(info.startedAt).toLocaleString(locale, { hour12: false }) })
                  : t('这个浏览器报告给网站的出口和指纹')}
              </p>
            </div>
            <Button variant="outline" onClick={() => void check()} disabled={exit.status === 'checking'}>
              <RefreshCwIcon data-icon="inline-start" />
              {t('重新检测')}
            </Button>
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Card>
              <CardHeader>
                <CardTitle className="text-muted-foreground text-sm font-medium">{t('出口 IP')}</CardTitle>
                <CardAction>
                  {exit.status === 'checking' ? <StateBadge state="checking">{t('检测中')}</StateBadge>
                    : exit.status === 'ok' ? <StateBadge state="ok">{t('已连接')}</StateBadge>
                      : <StateBadge state="bad">{t('检测失败')}</StateBadge>}
                </CardAction>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  {exit.status === 'checking' ? <Skeleton className="h-10 w-64" /> : (
                    <span className="font-mono text-3xl font-semibold tracking-tight break-all sm:text-4xl">{exitInfo?.ip ?? '—'}</span>
                  )}
                  {exitInfo ? <CopyButton value={exitInfo.ip} label="IP" /> : null}
                </div>
                <p className="flex items-center gap-2 text-base">
                  {exitInfo?.country ? <Badge variant="outline" className="font-mono">{exitInfo.country}</Badge> : null}
                  <span>
                    {exit.status === 'checking' ? t('正在通过这个配置的网络查询出口…')
                      : exit.status === 'failed' ? t('此配置的网络无法连接 IP 查询服务') : (place || t('地区未知'))}
                  </span>
                </p>
                {exitMeta.length ? (
                  <dl className="flex flex-wrap gap-2 text-xs">
                    {exitMeta.map((item) => (
                      <div key={item.label} className="bg-muted/60 flex gap-1.5 rounded-full border px-2.5 py-1">
                        <dt className="text-muted-foreground">{t(item.label)}</dt>
                        <dd>{item.value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {exit.status === 'failed' ? (
                  <>
                    <ErrorToast message={t('未能查询出口 IP')} description={exit.reason} />
                    <ol className="mt-2 list-decimal pl-4">
                      <li>{t('检查代理的地址、端口、类型和账号密码是否正确。')}</li>
                      <li>{t('确认这台电脑的网络满足代理服务商的条件（比如只能在中国大陆以外的网络使用）。')}</li>
                      <li>{t('在“配置管理”列表里点这一行的检测按钮，可以看到更具体的错误。')}</li>
                    </ol>
                  </>
                ) : null}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-muted-foreground text-sm font-medium">{t('一致性检查')}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col">
                  {(checks ?? checkNames.map((name) => ({ name, state: 'checking' as const, label: '检测中' }))).map((item) => (
                    <li key={item.name} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 border-b py-2.5 last:border-b-0">
                      <span className="text-sm font-medium">{t(item.name)}</span>
                      <StateBadge state={item.state}>{t(item.label)}</StateBadge>
                      {'detail' in item && item.detail ? (
                        <span className="text-muted-foreground col-span-2 text-xs break-words">{message(item.detail)}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground mt-2 text-xs">{t('时区、语言和 WebRTC 与出口对不上，是网站识别代理最常用的信号。')}</p>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>{t('配置信息')}</CardTitle></CardHeader>
              <CardContent>
                {info ? (
                  <Rows rows={[
                    { label: '名称', value: info.name },
                    { label: '配置 ID', value: info.id, copy: info.id, mono: true },
                    { label: '备注', value: info.remark },
                    { label: '代理类型', value: info.proxy ? info.proxy.scheme.toUpperCase() : t('不使用代理') },
                    { label: '代理地址', value: info.proxy ? info.proxy.host : t('本机网络'), mono: Boolean(info.proxy) },
                    { label: '跟随 IP', value: info.ipMatch.length ? info.ipMatch.map((field) => t(regionFields[field] ?? field)).join(t('、')) : t('不跟随') },
                    isFirefoxKernel(info.kernel)
                      ? { label: '浏览器内核', value: 'Firefox' }
                      : { label: '内核版本', value: info.kernel.replace(/^m/, 'Chrome ') },
                  ]} />
                ) : info === null ? (
                  <p className="text-muted-foreground text-sm">{t('从 巧狸 的配置管理打开浏览器时，这里显示配置的名称、代理和内核版本。')}</p>
                ) : <Skeleton className="h-40" />}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle>{t('指纹信息')}</CardTitle></CardHeader>
              <CardContent>
                {fingerprint ? (
                  <Rows rows={[
                    { label: '浏览器版本', value: fingerprint.browser },
                    { label: '操作系统', value: fingerprint.os },
                    { label: 'User Agent', value: fingerprint.userAgent, copy: fingerprint.userAgent, mono: true },
                    { label: '语言', value: fingerprint.languages.join(', ') },
                    { label: '时区', value: `${fingerprint.timezone}（${utcOffset(fingerprint.timezone)}）` },
                    { label: '当地时间', value: <LocalClock timeZone={fingerprint.timezone} /> },
                    { label: 'Do Not Track', value: fingerprint.doNotTrack ? t('已开启') : t('未开启') },
                  ]} />
                ) : <Skeleton className="h-40" />}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader><CardTitle>{t('设备与图形')}</CardTitle></CardHeader>
            <CardContent>
              {fingerprint ? (
                <Rows columns={2} rows={[
                  { label: '屏幕分辨率', value: fingerprint.screen },
                  { label: '可用区域', value: fingerprint.availableScreen },
                  { label: '像素比', value: String(fingerprint.pixelRatio) },
                  { label: '色深', value: t('{bits} 位', { bits: fingerprint.colorDepth }) },
                  { label: 'CPU 核心', value: fingerprint.cores && t('{count} 核', { count: fingerprint.cores }) },
                  { label: '内存', value: fingerprint.memory && `${fingerprint.memory} GB` },
                  { label: '触点数', value: String(fingerprint.touchPoints) },
                  { label: '配色', value: fingerprint.dark ? t('深色') : t('浅色') },
                  { label: 'WebGL 厂商', value: fingerprint.webglVendor },
                  { label: 'WebGL 渲染器', value: fingerprint.webglRenderer, mono: true },
                  { label: '架构', value: fingerprint.architecture },
                  { label: 'Canvas 摘要', value: fingerprint.canvas, mono: true },
                ]} />
              ) : <Skeleton className="h-40" />}
            </CardContent>
          </Card>

          <footer className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 pb-2 text-xs">
            <span>{t('以上是这个浏览器实际报告给网站的值。完整检测：')}</span>
            {[['BrowserScan', 'https://www.browserscan.net/'], ['BrowserLeaks', 'https://browserleaks.com/'], ['Pixelscan', 'https://pixelscan.net/']].map(([name, href]) => (
              <a key={name} href={href} target="_blank" rel="noreferrer" className="text-link hover:text-link-hover hover:underline">{name}</a>
            ))}
          </footer>
        </div>
      </main>
    </div>
  )
}
