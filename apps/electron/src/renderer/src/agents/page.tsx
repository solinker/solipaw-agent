import { useLayoutEffect, useRef, useState } from 'react'
import { Blocks, Cable, Check, Copy, PlugZap, Unplug } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { browserPluginId, type BrowserProgress, type ExternalEvent } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@solipaw/ui/components/select'
import { Spinner } from '@solipaw/ui/components/spinner'
import { cn } from '@solipaw/ui/lib/utils'
import { useCore, useCoreQuery } from '@/providers/desktop-provider'
import { useLocale } from '@/i18n/locale-provider'
import { Page } from '@/components/page-layout'
import { PluginsPanel } from '@/plugins'
import { BrowserProgressPanel } from '@/chat/browser-progress'

type Active = { scope: string; id: string; controller: AbortController }
type Grant = Extract<ExternalEvent, { type: 'ready' }>

function ExternalPanel() {
  const { client } = useCore()
  const { t, locale } = useLocale()
  const profiles = useCoreQuery(async core => (await core.workspace.fingerprints.options()).filter(item => item.kernel === 'm159'))
  const catalog = useCoreQuery(core => core.plugins.list())
  const enabled = catalog.data?.entries.some(item => item.manifest.id === browserPluginId && item.enabled)
  const [profileId, setProfile] = useState('')
  const [message, setMessage] = useState('')
  const [copied, setCopied] = useState(false)
  const [grant, setGrant] = useState<Grant>()
  const [progress, setProgress] = useState<BrowserProgress>()
  const owner = useRef<Active | undefined>(undefined)
  const choice = profiles.data?.find(item => item.id === profileId)
  const current = owner.current

  useLayoutEffect(() => {
    return () => {
      const active = owner.current
      owner.current = undefined
      if (active) {
        void client.external.stop({ scope: active.scope, id: active.id }).catch(() => undefined)
        active.controller.abort()
      }
    }
  }, [client])

  async function start() {
    if (!choice || !enabled || !catalog.data || owner.current) return
    const active = owner.current = { scope: catalog.data.scope, id: crypto.randomUUID(), controller: new AbortController() }
    setProgress({ phase: 'opening', step: 0 })
    setGrant(undefined)
    setMessage('')
    setCopied(false)
    try {
      const stream = await client.external.connect({ scope: active.scope, id: active.id, profileId }, { signal: active.controller.signal })
      for await (const event of stream) {
        if (owner.current !== active) break
        if (event.type === 'ready') setGrant(event)
        if (event.type === 'progress') setProgress(event.progress)
        if (event.type === 'closed') setMessage(event.message)
      }
    } catch {
      if (owner.current === active) setMessage(active.controller.signal.aborted ? '连接已断开。' : '无法启动本机连接。')
    } finally {
      if (owner.current === active) {
        owner.current = undefined
        setProgress(undefined)
        setGrant(undefined)
        catalog.refresh()
      }
    }
  }

  async function copy() {
    if (!grant) return
    try {
      await navigator.clipboard.writeText(grant.session)
      setCopied(true)
      setMessage('')
    } catch { setMessage('复制失败，请检查剪贴板权限。') }
  }

  function stop() {
    if (!current) return
    void client.external.stop({ scope: current.scope, id: current.id }).catch(() => undefined)
    current.controller.abort()
  }

  if (profiles.error || catalog.error) return <div role="alert" className="space-y-3">
    <p>{t(profiles.error || catalog.error || '')}</p>
    <Button onClick={() => { profiles.refresh(); catalog.refresh() }}>{t('重新加载')}</Button></div>
  if (!profiles.data || !catalog.data) return <Spinner />

  return <div className="grid gap-5 text-sm lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
    <section className="bg-card h-fit space-y-4 rounded-2xl border p-5">
      <h2 className="flex items-center gap-2 font-semibold"><Cable className="size-4" />{t('本机临时连接')}</h2>
      <p className="text-muted-foreground leading-relaxed">{t('仅允许外部工具操作一个标签页。每次读取和操作都要在此批准。页面内容可能发给外部模型，请检查其数据政策。')}</p>
      {!enabled ? <Link className="text-link underline" to="/plugins">{t('请先在 Agent 插件中启用浏览器插件并授予读取权限。')}</Link>
        : !profiles.data.length ? <Link className="text-link underline" to="/fingerprints">{t('先创建一个 m159 浏览器配置')}</Link>
        : <div className="flex flex-wrap items-center gap-2">
          <Select<string> value={profileId} disabled={!!current} onValueChange={value => setProfile(value ?? '')}>
            <SelectTrigger aria-label={t('选择浏览器配置')} className="min-w-40 flex-1">
              <span className="truncate">{choice?.name ?? t('选择浏览器配置')}</span></SelectTrigger>
            <SelectContent>{profiles.data.map(item => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
          </Select>
          {current ? <Button variant="outline" onClick={stop}><Unplug />{t('断开连接')}</Button>
            : <Button onClick={() => void start()} disabled={!choice}><PlugZap />{t('启动连接')}</Button>}
        </div>}
      {grant && <div className="bg-muted space-y-2 rounded-xl p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{t('授权有效至 {time}', { time: new Date(grant.expiresAt).toLocaleTimeString(locale) })}</span>
          <Button variant="outline" size="sm" data-testid="copy-session" onClick={() => void copy()}>{copied ? <Check /> : <Copy />}{t(copied ? '已复制' : '复制临时授权串')}</Button>
        </div>
        <p className="text-muted-foreground text-xs">{t('授权串仅交给可信的本机进程。请勿写入对话、日志或共享配置。')}</p>
      </div>}
      {current && progress && (progress.phase === 'running' && !progress.description && grant
        ? <p role="status" className="text-muted-foreground">{t('已就绪，等待外部工具请求。')}</p>
        : <BrowserProgressPanel external key={[progress.phase, progress.step, progress.requestId].join('/')}
          id={current.id} scope={current.scope} progress={progress} endpoint={t('已配对的本机进程')} />)}
      {message && <p role="status">{t(message)}</p>}
    </section>
    <section className="space-y-3 rounded-2xl border p-5">
      <h2 className="font-semibold">{t('接入方式')}</h2>
      <p className="text-muted-foreground leading-relaxed">{t('把临时授权串放入外部进程的 SOLIPAW_SESSION 环境变量，然后启动对应客户端。')}</p>
      <h3 className="font-medium">MCP · Codex / Claude Code</h3>
      <p className="text-muted-foreground">{t('在本机配置 stdio 服务，使用 Node.js 24 和服务入口的绝对路径。')}</p>
      <code className="bg-muted block rounded-lg p-3 text-xs wrap-anywhere">node …/packages/mcp-server/src/stdio.js</code>
      <h3 className="font-medium">DeepSeek Harness · Pi</h3>
      <p className="text-muted-foreground leading-relaxed">{t('安装对应扩展。Harness 中使用 /solipaw connect 配对，再用 /solipaw snapshot 请求快照。')}</p>
      <p className="text-muted-foreground border-t pt-3 text-xs">{t('离开此页、切换工作空间或 15 分钟到期后自动断开。浏览器继续运行。')}</p>
    </section>
  </div>
}

export function AgentsPage() {
  const { t } = useLocale()
  const { pathname } = useLocation()
  const external = pathname === '/plugins/connect'
  return <Page title="Agent 插件">
    <div className="max-w-5xl space-y-5">
      <nav aria-label={t('Agent 插件')} className="flex gap-4 border-b">
        {[{ to: '/plugins', icon: Blocks, text: '内置插件', active: !external },
          { to: '/plugins/connect', icon: Cable, text: '连接外部 Agent', active: external }].map(({ to, icon: Icon, text, active }) =>
          <Link key={to} to={to} aria-current={active ? 'page' : undefined}
            className={cn('flex items-center gap-2 border-b-2 px-1 pb-3 text-sm font-medium',
              active ? 'border-primary text-foreground' : 'text-muted-foreground hover:text-foreground border-transparent')}>
            <Icon className="size-4" />{t(text)}
          </Link>)}
      </nav>
      {external ? <ExternalPanel /> : <PluginsPanel />}
    </div>
  </Page>
}
