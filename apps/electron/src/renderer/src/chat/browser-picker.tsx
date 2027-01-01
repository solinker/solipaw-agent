import { useRef, useState } from 'react'
import { AppWindow, Check, ChevronDown, ChevronRight, Fingerprint, Globe, Plug } from 'lucide-react'
import type { ChatBrowserChoices, ChatBrowserTarget, ChatConnection } from '@solipaw/api/desktop'
import type { FingerprintOption } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@solipaw/ui/components/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@solipaw/ui/components/select'
import { useLocale } from '@/i18n/locale-provider'
import { useCoreQuery } from '@/providers/desktop-provider'
import { BrowserConnection, providers } from './browser-connection'

const localNames = { chrome: 'Google Chrome', edge: 'Microsoft Edge', chromium: 'Chromium' }
const row = 'h-9 gap-2.5 rounded-lg px-2.5 text-[13px]'
const label = 'px-2.5 pt-1.5 pb-1 text-xs font-normal'

export function useBrowserChoices(scope: string, target?: ChatBrowserTarget) {
  const { t } = useLocale()
  const query = useCoreQuery(client => client.chat.browsers({ scope }), [scope])
  const service = target?.kind === 'connection' ? query.data?.connections.find(item => item.id === target.connectionId) : undefined
  const available = target?.kind === 'connection' ? !!service : target && query.data?.local.includes(target.browser)
  const name = !target ? t('默认浏览器') : target.kind === 'local' ? localNames[target.browser]
    : service ? (service.name ?? t(providers[service.provider].name)) + ' · ' + target.profile.name : target.profile.name
  return { ...query, service, available, name }
}

type Props = {
  scope: string
  choices: ReturnType<typeof useBrowserChoices>
  profiles: ReturnType<typeof useCoreQuery<FingerprintOption[]>>
  target?: ChatBrowserTarget
  profileId: string | null
  disabled: boolean
  onChange(target: ChatBrowserTarget | undefined, profileId: string | null): void
}

export function BrowserPicker({ scope, choices, profiles, target, profileId, onChange, disabled }: Props) {
  const { t } = useLocale()
  const trigger = useRef<HTMLButtonElement>(null)
  const lastProfile = useRef(profileId)
  const [editing, setEditing] = useState<ChatConnection['provider']>()
  const profile = profiles.data?.find(item => item.id === profileId)
  const Icon = !target ? Globe : target.kind === 'local' ? AppWindow : Plug
  const missing = !!target && choices.status !== 'loading' && !choices.available
  const name = missing ? t('{name}（不可用）', { name: choices.name }) : choices.name
  const local = choices.data?.local ?? []
  const connections = choices.data?.connections ?? []
  function select(next?: ChatBrowserTarget) {
    if (!target) lastProfile.current = profileId
    onChange(next, next ? null : lastProfile.current)
    setEditing(undefined)
  }
  function updateConnections(next: ChatBrowserChoices['connections']) {
    choices.mutate(data => ({ ...data, connections: next }))
    choices.refresh()
  }

  return <div className="flex min-w-0 items-center gap-0.5">
    <DropdownMenu onOpenChange={open => { if (open) choices.refresh() }}>
      <DropdownMenuTrigger ref={trigger} disabled={disabled} aria-label={t('选择浏览器')} title={name}
        render={<Button type="button" variant="ghost" size="sm"
          className="data-popup-open:bg-muted max-w-56 min-w-0 gap-1.5 px-2 text-xs" />}>
        <Icon className="size-3.5" /><span className="truncate">{name}</span><ChevronDown className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" sideOffset={7} className="w-64 max-w-[calc(100vw-2rem)] rounded-xl p-1.5" aria-label={t('选择浏览器')}>
        <DropdownMenuItem className={row} onClick={() => select()}>
          <Globe /><span>{t('默认浏览器')}</span>{!target && <Check className="text-primary ml-auto" />}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel className={label}>{t('本地浏览器')}</DropdownMenuLabel>
          {local.map(browser => <DropdownMenuItem key={browser} className={row}
            onClick={() => select({ kind: 'local', browser })}>
            <AppWindow />{localNames[browser]}
            {target?.kind === 'local' && target.browser === browser && <Check className="text-primary ml-auto" />}
          </DropdownMenuItem>)}
          {choices.status === 'ready' && <p className="text-muted-foreground px-2.5 py-1 text-[11px] leading-4">
            {t(local.length ? '使用独立资料，首次使用需登录。' : '未检测到 Chrome、Edge 或 Chromium。')}
          </p>}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel className={label}>{t('连接第三方浏览器')}</DropdownMenuLabel>
          {(['adspower', 'bitbrowser'] as const).map(provider => (
            <DropdownMenuItem key={provider} className={row} disabled={!choices.data} onClick={() => setEditing(provider)}>
              <Plug /><span className="flex-1">{t(providers[provider].name)}</span>
              {choices.service?.provider === provider ? <Check className="text-primary" />
                : connections.some(item => item.provider === provider) && <span className="text-muted-foreground text-xs">{t('已保存')}</span>}
              <ChevronRight className="text-muted-foreground size-3.5" />
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        {choices.error && <DropdownMenuItem className={row} onClick={choices.refresh}>{t('重新加载')}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
    {!target && <Select<string> value={profileId ?? ''} disabled={disabled}
      onOpenChange={open => { if (open) profiles.refresh() }}
      onValueChange={value => onChange(undefined, value || null)}>
      <SelectTrigger size="sm" aria-label={t('选择浏览器配置')} title={profile?.name}
        className="hover:bg-muted max-w-44 min-w-0 border-transparent px-2 text-xs dark:bg-transparent">
        <Fingerprint className="size-3.5" />
        <span className="truncate">{profile?.name ?? t(profileId ? '原配置不可用' : '默认配置')}</span>
      </SelectTrigger>
      <SelectContent side="top" align="start" alignItemWithTrigger={false} className="w-64 max-w-[calc(100vw-2rem)] rounded-xl">
        <SelectItem value="" className="h-9 px-2.5 text-[13px]">{t('默认配置')}</SelectItem>
        {profiles.data?.map(item => <SelectItem key={item.id} value={item.id} aria-label={item.name}
          className="h-9 pl-2.5 text-[13px] *:min-w-0">
          <span className="truncate">{item.name}</span>
          {item.kernel && <span className="text-muted-foreground bg-muted ml-auto rounded px-1.5 py-0.5 text-[11px]">{item.kernel}</span>}
        </SelectItem>)}
      </SelectContent>
    </Select>}
    {editing && <BrowserConnection scope={scope} provider={editing} connections={connections} returnFocus={trigger}
      target={target?.kind === 'connection' ? target : undefined} onClose={() => setEditing(undefined)}
      onSave={(connection, profile) => {
        updateConnections([...connections.filter(item => item.id !== connection.id), connection])
        select({ kind: 'connection', connectionId: connection.id, profile })
      }}
      onRemove={id => {
        updateConnections(connections.filter(item => item.id !== id))
        if (target?.kind === 'connection' && target.connectionId === id) select()
        else setEditing(undefined)
      }} />}
  </div>
}
