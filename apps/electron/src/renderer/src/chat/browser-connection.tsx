import { useEffect, useRef, useState, type RefObject } from 'react'
import { Check, ChevronLeft, ChevronRight, LoaderCircle, Plug, RefreshCw, Trash2 } from 'lucide-react'
import type { ChatBrowserProfile, ChatBrowserSettings, ChatBrowserTarget, ChatConnection } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@solipaw/ui/components/select'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from '@/providers/desktop-provider'

export const providers = {
  adspower: { name: 'AdsPower', endpoint: 'http://127.0.0.1:50325', hint: '在 AdsPower 的「自动化 → API」中开启本地 API，选择 Chromium 环境。' },
  bitbrowser: { name: '比特浏览器', endpoint: 'http://127.0.0.1:54345', hint: '在比特浏览器的「系统设置」中开启本地 API，复制服务地址。' },
}

type Page = { profiles: ChatBrowserProfile[]; page: number; hasMore: boolean }
type Props = {
  scope: string
  provider: ChatConnection['provider']
  connections: ChatConnection[]
  target?: Extract<ChatBrowserTarget, { kind: 'connection' }>
  returnFocus: RefObject<HTMLButtonElement | null>
  onClose(): void
  onSave(connection: ChatConnection, profile: ChatBrowserProfile): void
  onRemove(id: string): void
}

export function BrowserConnection({ scope, provider, connections, target, returnFocus, onSave, onRemove, onClose }: Props) {
  const { client } = useCore()
  const { t } = useLocale()
  const definition = providers[provider]
  const saved = connections.filter(item => item.provider === provider)
  const [service, setService] = useState<ChatConnection | undefined>(() => saved.find(item => item.id === target?.connectionId) ?? saved[0])
  const [endpoint, setEndpoint] = useState(service?.endpoint ?? definition.endpoint)
  const [name, setName] = useState(service?.name ?? '')
  const [key, setKey] = useState('')
  const [search, setSearch] = useState('')
  const [result, setResult] = useState<Page>()
  const [selected, setSelected] = useState<ChatBrowserProfile>()
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState<'list' | 'save'>()
  const busy = !!pending
  const loading = useRef<AbortController | null>(null)
  useEffect(() => () => loading.current?.abort(), [])
  const settings: ChatBrowserSettings = {
    provider, endpoint: endpoint.trim(), name: name.trim() || undefined, id: service?.id, apiKey: key.trim() || undefined,
  }
  const matches = result?.profiles.filter(profile =>
    [profile.name, profile.id, profile.group, profile.number].some(value => value.toLowerCase().includes(search.trim().toLowerCase())))
  function invalidate() {
    setResult(undefined)
    setSelected(undefined)
    setConfirm(false)
    setError('')
  }
  function switchTo(id: string | null) {
    const next = saved.find(item => item.id === id)
    setService(next)
    setName(next?.name ?? '')
    setEndpoint(next?.endpoint ?? definition.endpoint)
    setKey('')
    invalidate()
  }
  async function run(action: 'list' | 'save', work: () => Promise<void>) {
    if (busy) return
    setPending(action)
    setError('')
    try {
      await work()
    } catch (cause) {
      if (action === 'list') setResult(undefined)
      setError(cause instanceof Error ? cause.message : '浏览器连接已失效，请重新连接。')
    } finally {
      setPending(undefined)
    }
  }
  function list(page = 0) {
    void run('list', async () => {
      setSelected(undefined)
      loading.current = new AbortController()
      const response = await client.chat.browserProfiles({ scope, settings, page }, { signal: loading.current.signal })
      setSearch('')
      setResult({ ...response, page })
      setSelected(response.profiles.find(profile => target?.connectionId === service?.id && target?.profile.id === profile.id))
    })
  }
  function apply() {
    if (!selected) return
    void run('save', async () => {
      const connection = await client.chat.saveBrowser({ scope, settings })
      onSave(connection, selected)
    })
  }
  function remove() {
    if (!service) return
    void run('save', async () => {
      await client.chat.removeBrowser({ scope, id: service.id })
      onRemove(service.id)
    })
  }

  return <Dialog open onOpenChange={open => { if (!open && pending !== 'save') onClose() }}>
    <DialogContent finalFocus={returnFocus} showCloseButton={pending !== 'save'} className="max-h-[85vh] gap-5 overflow-y-auto sm:max-w-[460px]">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Plug className="text-primary size-4" />
          {t('连接 {name}', { name: t(definition.name) })}</DialogTitle>
        <DialogDescription className="pr-5 text-xs leading-5">{t(definition.hint)}</DialogDescription>
      </DialogHeader>
      {!!saved.length && <div className="flex min-w-0 items-center gap-2">
        <Select<string> value={service?.id ?? ''} disabled={busy || confirm} onValueChange={switchTo}>
          <SelectTrigger aria-label={t('已有连接')} className="min-w-0 flex-1">
            <span className="truncate">{service?.endpoint ?? t('添加新连接')}</span>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {saved.map(item => <SelectItem key={item.id} value={item.id}>{item.name && item.name + ' · '}{item.endpoint}</SelectItem>)}
            <SelectItem value="">{t('添加新连接')}</SelectItem>
          </SelectContent>
        </Select>
        {service && !confirm && <Button variant="ghost" size="icon-sm" type="button" aria-label={t('移除连接')} title={t('移除连接')}
          disabled={busy} onClick={() => setConfirm(!confirm)}><Trash2 /></Button>}
      </div>}
      {confirm ? <p className="text-sm">{t('移除本机连接和密钥后，使用它的对话需要重新连接。第三方环境会保留。')}</p> : <>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="browser-name">{t('连接名称（可选）')}</Label>
            <Input id="browser-name" value={name} maxLength={100} disabled={busy} placeholder={t(definition.name)}
              onChange={event => setName(event.target.value)} />
          </div>
          {!service && <div className="grid gap-1.5">
            <Label htmlFor="browser-endpoint">{t('服务 API 地址')}</Label>
            <Input id="browser-endpoint" autoComplete="off" maxLength={256} value={endpoint} disabled={busy}
              onChange={event => { invalidate(); setEndpoint(event.target.value) }} />
          </div>}
          <div className="grid gap-1.5">
            <Label htmlFor="browser-key">{t('API 密钥（可选）')}</Label>
            <div className="flex gap-2">
              <Input id="browser-key" type="password" autoComplete="off" maxLength={2048} value={key} disabled={busy}
                placeholder={t(service?.hasKey ? '已保存，留空保留原密钥' : '启用 API 鉴权时填写')}
                onChange={event => { invalidate(); setKey(event.target.value) }} />
              <Button variant="outline" type="button" disabled={busy || !settings.endpoint} onClick={() => list(result?.page)}>
                {busy ? <LoaderCircle className="animate-spin" /> : result ? <RefreshCw /> : <Plug />}
                {t(result ? '刷新列表' : '连接服务')}
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">{t('密钥仅加密保存在本机。')}</p>
          </div>
        </div>
        {result && <div className="grid min-w-0 gap-2 border-t pt-3">
          <div className="flex items-center gap-1">
            <Label className="mr-auto">{t('浏览器环境')}</Label>
            {(result.hasMore || result.page > 0) && <>
              <Button variant="ghost" type="button" size="icon-xs" aria-label={t('上一页')} disabled={busy || !result.page}
                onClick={() => list(result.page - 1)}><ChevronLeft /></Button>
              <span className="text-muted-foreground text-xs tabular-nums">{result.page + 1}</span>
              <Button variant="ghost" type="button" size="icon-xs" aria-label={t('下一页')} disabled={busy || !result.hasMore}
                onClick={() => list(result.page + 1)}><ChevronRight /></Button>
            </>}
          </div>
          {result.profiles.length > 5 && <Input disabled={busy} type="search" aria-label={t('搜索本页环境')} placeholder={t('搜索本页环境')}
            value={search} onChange={event => { setSearch(event.target.value); setSelected(undefined) }} />}
          <div className="max-h-44 overflow-y-auto rounded-lg border p-1">
            {matches?.map(profile => (
              <Button key={profile.id} variant="ghost" type="button" disabled={busy} aria-pressed={profile.id === selected?.id}
                className="aria-pressed:bg-muted h-auto w-full justify-start py-2 text-left" onClick={() => setSelected(profile)}>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate">{profile.name}</span>
                  <span className="text-muted-foreground truncate text-xs font-normal">{[profile.group, profile.number && '#' + profile.number, profile.id].filter(Boolean).join(' · ')}</span>
                </span>
                {profile.id === selected?.id && <Check className="text-primary" />}
              </Button>
            ))}
            {!!result.profiles.length && !matches?.length && <p className="text-muted-foreground p-3 text-center text-xs">{t('没有匹配的环境')}</p>}
            {!result.profiles.length && <p className="text-muted-foreground p-3 text-center text-xs">{t('当前页没有浏览器环境，请在浏览器中创建后刷新。')}</p>}
          </div>
        </div>}
      </>}
      {error && <p role="alert" className="text-destructive text-xs">{t(error)}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending === 'save'} onClick={() => confirm ? setConfirm(false) : onClose()}>{t('取消')}</Button>
        {confirm ? <Button type="button" variant="destructive" disabled={busy} onClick={remove}>{t('移除连接')}</Button>
          : <Button type="button" disabled={busy || !selected} onClick={apply}>{t('用于当前对话')}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
