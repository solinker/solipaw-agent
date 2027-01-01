import { useRef, useState } from 'react'
import { ArrowUpIcon, ChevronsUpIcon, GripVerticalIcon, XIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import {
  fingerprintConfigSchema,
  fieldId,
  getIn,
  setIn,
  hostLocale,
  ipAllowGeolocation,
  languagePresets,
  timezones,
  webrtcProxyNeed,
  type ProxyPoolRef,
} from '@solipaw/contracts'
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from '@solipaw/ui/components/select'
import { PanelSummary, SettingsPanel } from './settings-panel'
import { useLocale } from '@/i18n/locale-provider'
import { FingerprintPresetPicker } from '../fingerprint-preset-picker'
import type { ProxyPoolState } from '../../../_hooks/use-proxy-pool'
import { ConnectionField } from './advanced-section'
import type { ProxyDraft } from '../proxy-fieldset'
import { ProxySourceFields, type useProxyChoice } from '../proxy-source-fields'
import { EditorSection, Field, ModeField, NumberField, useEditor, useEditorShell } from './fields'

/** 代理来源（手动、代理配置、分组）在 `ProxySourceFields`（和列表的“修改代理”共用）。 */
export function ProxySection({
  selection,
  proxies,
  password,
  onPassword,
  pool,
  onPool,
}: {
  selection: ReturnType<typeof useProxyChoice>
  proxies: ProxyPoolState
  password: string
  onPassword: (value: string) => void
  pool: ProxyPoolRef | undefined
  onPool: (pool: ProxyPoolRef | undefined) => void
}) {
  const { draft, set, errors, disabled, state, savedId } = useEditorShell()
  return (
    <EditorSection id="proxy" title="代理">
      <ProxySourceFields
        selection={selection}
        proxies={proxies}
        pool={pool}
        onPool={onPool}
        value={draft.proxy as ProxyDraft | undefined}
        password={password}
        onChange={(proxy) => set('proxy', proxy)}
        onPassword={onPassword}
        state={state}
        fingerprintId={savedId}
        disabled={disabled}
        errors={errors}
      />
      {pool?.kind === 'group' && <ExitHint group />}
    </EditorSection>
  )
}

const timezoneModes = [
  { value: 'ip', label: '基于 IP' },
  { value: 'native', label: '真实' },
  { value: 'custom', label: '自定义' },
] as const
const languageModes = [
  { value: 'ip', label: '基于 IP' },
  { value: 'custom', label: '自定义' },
] as const
const geolocationModes = [
  { value: 'ip', label: '基于 IP' },
  { value: 'custom', label: '自定义' },
  { value: 'block', label: '禁止' },
] as const
type GeolocationMode = (typeof geolocationModes)[number]['value']

function ExitHint({ group = false }: { group?: boolean }) {
  const { t, locale } = useLocale()
  const { exit } = useEditorShell()
  return (
    <p className="text-muted-foreground text-xs">
      {group
        ? t('启动时选择代理并确定出口')
        : exit
          ? t('上次检测于 {time}，启动时重新确定', {
              time: new Date(exit.checkedAt).toLocaleString(locale),
            })
          : t('出口未检测，启动时确定')}
    </p>
  )
}

function RegionPreview({ value }: { value?: string | undefined }) {
  return value ? <p className="text-muted-foreground text-xs">{value}</p> : null
}

function LanguageList() {
  const { t, locale } = useLocale()
  const { draft, set, disabled } = useEditor()
  const languages = (getIn(draft, 'locale.languages') as string[] | undefined) ?? []
  const dragged = useRef<number | null>(null)
  const move = (from: number, to: number) => {
    const next = languages.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    set('locale.languages', next)
  }
  const names = new Intl.DisplayNames([locale], { type: 'language' })
  return (
    <div className="rounded-lg border">
      {languages.map((language, index) => (
        <div
          key={language}
          onDragOver={(event) => {
            if (dragged.current !== null) event.preventDefault()
          }}
          onDrop={(event) => {
            if (dragged.current !== null) {
              event.preventDefault()
              move(dragged.current, index)
              dragged.current = null
            }
          }}
          className="flex items-center justify-between gap-2 border-b py-1 pr-1 pl-3 text-sm"
        >
          <span
            className="text-muted-foreground cursor-grab"
            draggable={!disabled}
            onDragStart={(event) => {
              dragged.current = index
              event.dataTransfer.setData('text/plain', language)
            }}
            onDragEnd={() => {
              dragged.current = null
            }}
          >
            <GripVerticalIcon className="size-4" />
          </span>
          <span className="min-w-0 flex-1 truncate">
            {names.of(language)} <span className="text-muted-foreground text-xs">{language}</span>
            {index === 0 && <span className="text-muted-foreground ml-2 text-xs">{t('首选')}</span>}
          </span>
          {index > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t('上移') + ' ' + language}
              disabled={disabled}
              onClick={() => move(index, index - 1)}
            >
              <ArrowUpIcon />
            </Button>
          )}
          {index > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t('设为首选 {name}', { name: language })}
              title={t('设为首选语言')}
              disabled={disabled}
              onClick={() => move(index, 0)}
            >
              <ChevronsUpIcon />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('删除 {name}', { name: language })}
            disabled={disabled || languages.length === 1}
            onClick={() =>
              set(
                'locale.languages',
                languages.filter((item) => item !== language)
              )
            }
          >
            <XIcon />
          </Button>
        </div>
      ))}
      <div className="p-1.5">
        <FingerprintPresetPicker
          label={t('添加语言')}
          placeholder="添加语言"
          value=""
          options={languagePresets.filter(({ value }) => {
            const size = new Set([...languages, ...value.split(',')]).size
            return size > languages.length && size <= 10
          })}
          disabled={disabled || languages.length >= 10}
          onChange={(value) =>
            set('locale.languages', [...new Set([...languages, ...value.split(',')])])
          }
        />
      </div>
    </div>
  )
}

/**
 * 基于 IP 和自定义坐标时，网站申请定位的默认处理。基于 IP 的“始终允许”见 `ipAllowGeolocation`。
 */
function GeolocationPermission({ matched }: { matched: boolean }) {
  const { draft, set } = useEditor()
  const permission = getIn(draft, 'geolocation.permission') === 'allow' ? 'allow' : 'prompt'
  const choose = (next: string) => {
    if (matched) set('geolocation', next === 'allow' ? ipAllowGeolocation : undefined)
    else set('geolocation.permission', next === 'allow' ? next : undefined)
  }
  return (
    <ModeField
      label="定位权限"
      value={permission}
      onChange={choose}
      options={[
        { value: 'prompt', label: '使用浏览器默认权限' },
        { value: 'allow', label: '始终允许' },
      ]}
    />
  )
}

export function RegionSection({ grouped, pooled }: { grouped: boolean; pooled: boolean }) {
  const [panel, open] = useState<'languages' | 'geolocation'>()
  const { t } = useLocale()
  const { draft, set, disabled, ipMatch, setMatched, exit, catalog } = useEditor()
  const timezone = getIn(draft, 'locale.timezone') as string | undefined
  const timezoneMode = ipMatch.includes('timezone') ? 'ip' : timezone ? 'custom' : 'native'
  const languageMode = ipMatch.includes('languages') ? 'ip' : 'custom'
  const languages = getIn(draft, 'locale.languages') as string[] | undefined
  const geolocation = draft.geolocation as
    | {
        mode: string
        permission?: string
        latitude?: number
        longitude?: number
        accuracy?: number
      }
    | undefined
  // 不跟随出口又没有坐标时是这台电脑的真实位置：这里没有这个选项，都不选中，由用户选一个。
  const geolocationMode: GeolocationMode | undefined =
    geolocation?.permission === 'block'
      ? 'block'
      : ipMatch.includes('geolocation')
        ? 'ip'
        : geolocation?.mode === 'fixed'
          ? 'custom'
          : undefined
  // 切到自定义时从出口或这台电脑的值开始，用户只改需要改的部分。
  const host = () =>
    hostLocale(navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone)
  return (
    <>
      <EditorSection id="region" title="地区">
        {pooled && !grouped && ipMatch.length > 0 && <ExitHint />}
        <ModeField
          path="locale.timezone"
          label="时区"
          value={timezoneMode}
          options={timezoneModes}
          onChange={(next) => {
            setMatched('timezone', next === 'ip')
            set(
              'locale.timezone',
              next === 'custom' ? (exit?.timezone ?? host().timezone) : undefined
            )
          }}
        >
          {timezoneMode === 'ip' && <RegionPreview value={exit?.timezone} />}
          {timezoneMode === 'native' && <RegionPreview value={t('使用这台电脑的时区')} />}
          {timezoneMode === 'custom' && (
            <FingerprintPresetPicker
              label={t('时区')}
              value={timezone ?? ''}
              options={timezones}
              disabled={disabled}
              onChange={(value) => set('locale.timezone', value)}
            />
          )}
        </ModeField>
        <ModeField
          path="locale.languages"
          label="语言"
          value={languageMode}
          options={languageModes}
          onChange={(next) => {
            if (next === 'custom') return open('languages')
            setMatched('languages', true)
            set('locale.languages', undefined)
          }}
        >
          {languageMode === 'ip' ? (
            <RegionPreview value={exit?.languages.join(', ')} />
          ) : (
            <PanelSummary
              paths={['locale.languages']}
              action="编辑语言"
              summary={languages?.join(', ') || t('跟随本机')}
              onOpen={() => open('languages')}
            />
          )}
        </ModeField>
        {panel === 'languages' && (
          <SettingsPanel
            title="编辑语言"
            onClose={() => open(undefined)}
            initial={setIn(
              draft,
              'locale.languages',
              languages ?? exit?.languages ?? host().languages
            )}
            changed={languageMode === 'ip'}
            valid={(next) => fingerprintConfigSchema.shape.locale.safeParse(next.locale).success}
            onApply={(next) => {
              setMatched('languages', false)
              set('locale.languages', getIn(next, 'locale.languages'))
            }}
          >
            <LanguageList />
          </SettingsPanel>
        )}
        <ModeField
          path="geolocation"
          label="地理位置"
          value={geolocationMode}
          options={
            catalog.kernel.geolocationPermission
              ? geolocationModes
              : geolocationModes.filter((item) => item.value !== 'block')
          }
          onChange={(next) => {
            if (next === 'custom') return open('geolocation')
            setMatched('geolocation', next === 'ip')
            const allow = geolocation?.permission === 'allow'
            if (next === 'block') set('geolocation', { mode: 'native', permission: 'block' })
            else if (next === 'ip') set('geolocation', allow ? ipAllowGeolocation : undefined)
          }}
        >
          {geolocationMode === 'ip' && (
            <RegionPreview value={exit ? `${exit.latitude}, ${exit.longitude}` : undefined} />
          )}
          {geolocationMode === 'block' && <RegionPreview value={t('网站无法读取位置')} />}
          {geolocationMode === undefined && <RegionPreview value={t('使用这台电脑的真实位置')} />}
          {geolocationMode === 'custom' && (
            <PanelSummary
              action="编辑坐标"
              paths={['geolocation']}
              summary={
                [geolocation?.latitude, geolocation?.longitude].join(', ') +
                (geolocation?.accuracy ? ' · ±' + geolocation.accuracy + ' m' : '')
              }
              onOpen={() => open('geolocation')}
            />
          )}
        </ModeField>
        {(geolocationMode === 'ip' || geolocationMode === 'custom') &&
          catalog.kernel.geolocationPermission && (
            <GeolocationPermission matched={geolocationMode === 'ip'} />
          )}
        {panel === 'geolocation' && (
          <SettingsPanel
            title="编辑坐标"
            onClose={() => open(undefined)}
            initial={
              geolocationMode === 'custom'
                ? draft
                : setIn(draft, 'geolocation', {
                    mode: 'fixed',
                    accuracy: 1000,
                    ...(exit && { latitude: exit.latitude, longitude: exit.longitude }),
                    ...(geolocation?.permission === 'allow' && { permission: 'allow' }),
                  })
            }
            changed={geolocationMode !== 'custom'}
            valid={(next) =>
              !!next.geolocation &&
              fingerprintConfigSchema.shape.geolocation.safeParse(next.geolocation).success
            }
            onApply={(next) => {
              setMatched('geolocation', false)
              set('geolocation', next.geolocation)
            }}
          >
            <NumberField
              path="geolocation.latitude"
              label="纬度"
              min={-90}
              max={90}
              step={0.0001}
            />
            <NumberField
              path="geolocation.longitude"
              label="经度"
              min={-180}
              max={180}
              step={0.0001}
            />
            <NumberField path="geolocation.accuracy" label="精度（米）" min={1} max={100000} />
            <p className="text-muted-foreground text-xs">
              {t('纬度 −90 至 90，经度 −180 至 180，精度 1 至 100000 米')}
            </p>
          </SettingsPanel>
        )}
      </EditorSection>
      <EditorSection id="network-parameters" title="网络参数">
        <WebrtcFields pooled={pooled} />
        <ConnectionField />
      </EditorSection>
    </>
  )
}

const webrtcHints: Record<string, string> = {
  auto: '由内核根据连接方式选择',
  block: '限制未经过代理的 UDP 连接',
  masked: '使用代理出口 IP 和指定的内网 IP',
  native: '使用真实网络地址，可能绕过代理',
  disabled: '网站无法使用 WebRTC',
  proxy_udp: '通过支持 UDP 的 SOCKS5 代理连接',
}
const AUTO = 'auto'
const webrtcModes = [
  { value: AUTO, label: '自动' },
  { value: 'block', label: '转发' },
  { value: 'masked', label: '替换' },
  { value: 'native', label: '真实' },
  { value: 'disabled', label: '禁用' },
  { value: 'proxy_udp', label: '代理 UDP' },
] as const

/** 替换和代理 UDP 随时可选；还没有满足的条件写在下面（代理就在同一分类的上方）。 */
export function WebrtcFields({ pooled = false }: { pooled?: boolean }) {
  const { t } = useLocale()
  const { draft, set, disabled, catalog } = useEditor()
  const mode = (getIn(draft, 'webrtc.mode') as string | undefined) ?? AUTO
  const missing = {
    proxy: '此模式需要代理，请在上方填写代理地址。',
    socks5: '代理 UDP 需要 SOCKS5 代理，请将上方代理类型改为 SOCKS5。',
    none: undefined,
  }[webrtcProxyNeed(mode, getIn(draft, 'proxy.server') as string | undefined, pooled) ?? 'none']
  return (
    <>
      <Field path="webrtc.mode" label="WebRTC">
        <Select
          value={mode}
          disabled={disabled}
          onValueChange={(value) =>
            value &&
            value !== mode &&
            set(
              'webrtc',
              value === 'masked'
                ? { mode: 'masked', local_ip: '192.168.1.23' }
                : value === AUTO
                  ? undefined
                  : { mode: value }
            )
          }
        >
          <SelectTrigger id={fieldId('webrtc.mode')} className="w-full">
            <SelectValue>
              {t(webrtcModes.find((item) => item.value === mode)?.label ?? mode)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {webrtcModes
              .filter(
                (item) => item.value === AUTO || catalog.kernel.webrtcModes.includes(item.value)
              )
              .map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {t(item.label)}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        {missing ? (
          <p className="text-warning text-xs">{t(missing)}</p>
        ) : (
          <p className="text-muted-foreground text-xs">{t(webrtcHints[mode] ?? '')}</p>
        )}
      </Field>
      {mode === 'masked' && (
        <Field path="webrtc.local_ip" label="内网 IP">
          <Input
            id={fieldId('webrtc.local_ip')}
            value={String(getIn(draft, 'webrtc.local_ip') ?? '')}
            placeholder="192.168.1.23"
            disabled={disabled}
            onChange={(event) => set('webrtc.local_ip', event.target.value)}
          />
        </Field>
      )}
    </>
  )
}
