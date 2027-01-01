import { useState } from 'react'
import {
  fingerprintConfigSchema,
  fingerprintDefaultLaunchArgs,
  fingerprintLaunchArgsSchema,
  type FingerprintConfig,
  isProfileBadgeArg,
  profileBadgeSwitches,
  allTlsCiphers,
  fieldId,
  getIn,
  tlsCiphers,
  withTlsCipher,
} from '@solipaw/contracts'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { Switch } from '@solipaw/ui/components/switch'
import { Button } from '@solipaw/ui/components/button'
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverTitle,
} from '@solipaw/ui/components/popover'
import { ListPanel } from './list-panel'
import { useLocale } from '@/i18n/locale-provider'
import { muteArg } from '../../_lib/fingerprint-categories'
import { PanelSummary, SettingsPanel } from './settings-panel'
import {
  EditorSection,
  FieldMessage,
  SwitchRow,
  ModeField,
  Row,
  useEditor,
  useEditorShell,
} from './fields'

// 选项统一：取值方式的第一项永远是“默认”（不写配置），禁用/静音/开启这类动作放第二项。
// 标签直接说动作本身，不用“启用/关闭”去描述一个“禁用”的开关，避免读反。
const trackModes = [
  { value: 'default', label: '默认' },
  { value: 'on', label: '开启' },
  { value: 'off', label: '关闭' },
] as const
const blockModes = [
  { value: 'off', label: '默认' },
  { value: 'on', label: '禁用' },
] as const
const connectionModes = [
  { value: 'native', label: '真实' },
  { value: '4g', label: '4G' },
  { value: '3g', label: '3G' },
  { value: '2g', label: '2G' },
] as const

/** 默认时沿用内核自身的选择。显式关闭与未配置分开保存。 */
function PrivacySignalField({
  path,
  label,
}: {
  path: 'privacy.do_not_track' | 'privacy.global_privacy_control'
  label: string
}) {
  const { draft, set } = useEditor()
  const enabled = getIn(draft, path)
  return (
    <ModeField
      path={path}
      label={label}
      value={enabled === undefined ? 'default' : enabled ? 'on' : 'off'}
      options={trackModes}
      onChange={(next) => set(path, next === 'default' ? undefined : next === 'on')}
    />
  )
}

/**
 * 省略时内核拒绝公网页面访问本机和内网；有放行地址时要写 `block`。
 * 新建配置默认写 `native`（关闭，见 `createFingerprintDraft`），已有配置省略字段的保持保护。
 */
function PortProtectionField() {
  const { t } = useLocale()
  const {
    draft,
    set,
    disabled,
    catalog: { kernel },
  } = useEditor()
  const exceptions = kernel.engine !== 'gecko' || kernel.localNetworkAllow
  const protect = getIn(draft, 'local_network.mode') !== 'native'
  const [open, setOpen] = useState(false)
  const [previous, remember] = useState<unknown>()
  const addresses = (getIn(draft, 'local_network.allow') as string[] | undefined) ?? []
  const network = (items: string[]) => (items.length ? { mode: 'block', allow: items } : undefined)
  return (
    <>
      <SwitchRow
        label="端口扫描保护"
        disabled={disabled}
        checked={protect}
        onChange={(on) => {
          if (!on) remember(draft.local_network)
          set('local_network', on ? previous : { mode: 'native' })
        }}
      />
      {protect && exceptions && (
        <Row label="允许访问的地址">
          <PanelSummary
            paths={['local_network.allow']}
            action="编辑列表"
            label="编辑允许访问的地址"
            summary={
              addresses.length
                ? t('已设置 {count} 个地址', { count: addresses.length })
                : t('未设置')
            }
            onOpen={() => setOpen(true)}
          />
          {open && (
            <ListPanel
              title="编辑允许访问的地址"
              label="允许访问的本地地址"
              placeholder="localhost:3000"
              value={addresses}
              check={(items) =>
                fingerprintConfigSchema.shape.local_network.safeParse(network(items))
              }
              onClose={() => setOpen(false)}
              onApply={(items) => set('local_network', network(items))}
            />
          )}
          {kernel.engine === 'gecko' && (
            <p className="text-muted-foreground text-xs">
              {t('例外地址仍需 Firefox 许可。localhost 与回环 IP 分别匹配。')}
            </p>
          )}
        </Row>
      )}
    </>
  )
}

function HostBlockField() {
  const { t } = useLocale()
  const { draft, set } = useEditor()
  const [open, setOpen] = useState(false)
  const path = 'content_blocking.hosts'
  const hosts = (getIn(draft, path) as string[] | undefined) ?? []
  return (
    <Row label="黑名单域名">
      <PanelSummary
        paths={[path]}
        action="编辑列表"
        label="编辑黑名单域名"
        summary={hosts.length ? t('已设置 {count} 个域名', { count: hosts.length }) : t('未设置')}
        onOpen={() => setOpen(true)}
      />
      {open && (
        <ListPanel
          title="编辑黑名单域名"
          label="黑名单域名"
          placeholder="ads.example.com"
          value={hosts}
          check={(items) =>
            fingerprintConfigSchema.shape.content_blocking.safeParse(
              items.length ? { hosts: items } : undefined
            )
          }
          onClose={() => setOpen(false)}
          onApply={(items) => set(path, items.length ? items : undefined)}
        />
      )}
    </Row>
  )
}

function ContentBlockField({ name, label }: { name: 'images' | 'media'; label: string }) {
  const { draft, set, disabled } = useEditor()
  const path = `content_blocking.${name}`
  return (
    <SwitchRow
      label={label}
      disabled={disabled}
      checked={!!getIn(draft, path)}
      onChange={(on) => set(path, on || undefined)}
    />
  )
}

/** 连接类型影响 navigator.connection 和相关请求头，不区分 Wi-Fi 和移动网络。 */
export function ConnectionField() {
  const { draft, set } = useEditor()
  return (
    <ModeField
      label="连接类型"
      hint="仅影响网页读取的网络类型，实际网速不变。"
      value={
        (getIn(draft, 'network_info.effective_type') as '4g' | '3g' | '2g' | undefined) ?? 'native'
      }
      options={connectionModes}
      onChange={(next) =>
        set('network_info', next === 'native' ? undefined : { effective_type: next })
      }
    />
  )
}

/**
 * 默认静音：Chrome 原生的 `--mute-audio`，整个浏览器进程不出声，视频照常加载播放（和“禁用音视频”不同）。
 * 值就是启动参数里有没有这一行，不新增契约字段；内置浏览器和替身 Chromium 都会原样传入。
 */
export function MuteField() {
  const { launchArgs, setLaunchArgs, disabled } = useEditorShell()
  const muted = launchArgs.includes(muteArg)
  return (
    <Row label="启动时静音" htmlFor="fp-muted">
      <div className="flex min-h-8 items-center">
        <Switch
          id="fp-muted"
          checked={muted}
          disabled={disabled}
          onCheckedChange={(next) =>
            setLaunchArgs([
              ...launchArgs.filter((arg) => arg !== muteArg),
              ...(next ? [muteArg] : []),
            ])
          }
        />
      </div>
    </Row>
  )
}

/** 只去掉界面：F12、菜单、右键检查和查看源代码；脚本和自动化用的调试通道照常。 */
function DeveloperToolsField() {
  const { draft, set } = useEditor()
  return (
    <ModeField
      label="禁用开发者工具"
      value={getIn(draft, 'developer_tools.mode') === 'disabled' ? 'on' : 'off'}
      options={blockModes}
      onChange={(next) => set('developer_tools', next === 'on' ? { mode: 'disabled' } : undefined)}
    />
  )
}

function TlsField() {
  const { t } = useLocale()
  const { draft, set } = useEditor()
  const [open, setOpen] = useState(false)
  const tls = draft.tls as FingerprintConfig['tls']
  const count = tls
    ? tlsCiphers.filter((item) => tls[`ciphers${item.version}`]?.includes(item.id) === false).length
    : 0
  return (
    <ModeField
      label="禁用 TLS 特性"
      value={tls ? 'on' : 'off'}
      options={blockModes}
      onChange={(next) => (next === 'on' ? setOpen(true) : set('tls', undefined))}
    >
      {tls && (
        <PanelSummary
          action="编辑列表"
          paths={['tls']}
          summary={t('已禁用 {count} 项', { count })}
          onOpen={() => setOpen(true)}
        />
      )}
      {open && (
        <SettingsPanel
          title="禁用 TLS 特性"
          initial={{ ...draft, tls: tls ?? allTlsCiphers }}
          onClose={() => setOpen(false)}
          onApply={(next) => set('tls', next.tls)}
        >
          <TlsOptions />
        </SettingsPanel>
      )}
    </ModeField>
  )
}

/** 打开开关表示禁用，每组至少留一项。 */
function TlsOptions() {
  const { draft, set, disabled } = useEditor()
  const tls = draft.tls as NonNullable<FingerprintConfig['tls']>
  return (
    <div className="grid min-w-0 gap-y-3">
      {tlsCiphers.map(({ id, version, name }) => {
        const kept: readonly number[] =
          tls[`ciphers${version}`] ?? allTlsCiphers[`ciphers${version}`]
        const on = kept.includes(id)
        return (
          <div key={id} className="flex min-w-0 items-center gap-2">
            <Switch
              id={`fp-tls-${id}`}
              checked={!on}
              disabled={disabled || (on && kept.length === 1)}
              onCheckedChange={(checked) =>
                set(`tls.ciphers${version}`, withTlsCipher(kept, version, id, !checked))
              }
            />
            <Label
              htmlFor={`fp-tls-${id}`}
              className="min-w-0 text-[length:var(--ui-caption-size)] wrap-anywhere"
            >
              {name}
            </Label>
          </div>
        )
      })}
    </div>
  )
}

const badgeFields = [
  [profileBadgeSwitches.label, '工具栏名称', '最多 32 个字符'],
  [profileBadgeSwitches.dock, '图标短名', '最多 8 个字符'],
  [profileBadgeSwitches.color, '标识颜色', '#1e6f63 / plain / text / none'],
] as const

function BadgeColor({ value, change }: { value: string; change(value: string): void }) {
  const { t } = useLocale()
  const { disabled } = useEditor()
  const color = /^#?[0-9a-f]{6}$/i.test(value) ? '#' + value.replace('#', '') : undefined
  const [open, setOpen] = useState(false)
  return (
    <div className="flex items-center gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={disabled}
              aria-label={t('选择标识颜色')}
            />
          }
        >
          <span className="bg-muted size-4 rounded-sm border" style={{ backgroundColor: color }} />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 space-y-3">
          <PopoverTitle>{t('标识颜色')}</PopoverTitle>
          <div className="flex justify-between">
            {['#1e6f63', '#2f68bd', '#7052b8', '#bd4769', '#c16129', '#a48124'].map((hex) => (
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="size-7 rounded-full border ring-offset-2 aria-pressed:ring-2"
                key={hex}
                style={{ backgroundColor: hex }}
                aria-pressed={color?.toLowerCase() === hex}
                aria-label={hex}
                onClick={() => {
                  change(hex)
                  setOpen(false)
                }}
              />
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1">
            {[
              ['', '默认'],
              ['plain', '纯色'],
              ['text', '文字'],
              ['none', '无'],
            ].map(([key, label]) => (
              <Button
                key={key}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  change(key!)
                  setOpen(false)
                }}
              >
                {t(label!)}
              </Button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      <Input
        id={fieldId(profileBadgeSwitches.color)}
        value={value}
        disabled={disabled}
        placeholder="#1e6f63 / plain / text / none"
        onChange={(event) => change(event.target.value)}
      />
    </div>
  )
}

function ProfileBadgeFields() {
  const { t } = useLocale()
  const {
    catalog: { kernel },
    launchArgs,
    setLaunchArgs,
    disabled,
  } = useEditor()
  return badgeFields.map(([name, label, placeholder]) => {
    const prefix = name + '='
    const matches = (arg: string) => arg.split('=', 1)[0] === name
    const value = launchArgs.find(matches)?.slice(prefix.length) ?? ''
    if (name === profileBadgeSwitches.dock && kernel.platform === 'linux' && !value) return null
    const change = (next: string) =>
      setLaunchArgs([
        ...launchArgs.filter((arg) => !matches(arg)),
        ...(next ? [prefix + next] : []),
      ])
    return (
      <Row
        key={name}
        label={label}
        htmlFor={fieldId(name)}
        hint={
          name === profileBadgeSwitches.label
            ? '标识在下次启动时生效，名称在本机进程参数中可见，请勿填写凭据。'
            : undefined
        }
      >
        {name === profileBadgeSwitches.color ? (
          <BadgeColor value={value} change={change} />
        ) : (
          <Input
            id={fieldId(name)}
            value={value}
            disabled={disabled}
            placeholder={t(placeholder)}
            onChange={(event) => change(event.target.value)}
          />
        )}
        <FieldMessage paths={[name]} />
      </Row>
    )
  })
}

/** 按行分：`--blink-settings=a=1,b=2` 的值里有逗号。 */
function LaunchArgsField() {
  const { t } = useLocale()
  const {
    launchArgs,
    setLaunchArgs,
    catalog: { kernel },
  } = useEditor()
  const [open, setOpen] = useState(false)
  const badgeArgs = kernel.profileBadge ? launchArgs.filter(isProfileBadgeArg) : []
  const freeArgs = launchArgs.filter((arg) => arg !== muteArg && !badgeArgs.includes(arg))
  const merge = (lines: string[]) => {
    if (lines.length === freeArgs.length && lines.every((line, i) => line === freeArgs[i]))
      return [...launchArgs]
    const muted = launchArgs.includes(muteArg) || lines.includes(muteArg)
    const remaining = badgeArgs.filter(
      (arg) => !lines.some((line) => line.split('=', 1)[0] === arg.split('=', 1)[0])
    )
    return [...lines.filter((line) => line !== muteArg), ...remaining, ...(muted ? [muteArg] : [])]
  }
  return (
    <Row label="启动参数">
      <PanelSummary
        action="编辑参数"
        paths={['launchArgs']}
        summary={freeArgs.length ? t('已设置 {count} 项', { count: freeArgs.length }) : t('未设置')}
        onOpen={() => setOpen(true)}
      />
      {open && (
        <ListPanel
          title="编辑启动参数"
          label="启动参数"
          placeholder="每行一个启动参数"
          value={freeArgs}
          defaults={fingerprintDefaultLaunchArgs.filter((arg) => arg !== muteArg)}
          parse={(text) =>
            text
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean)
          }
          check={(lines) =>
            fingerprintLaunchArgsSchema.safeParse(
              merge(lines).filter(
                (arg) =>
                  !badgeArgs.includes(arg) ||
                  lines.includes(arg) ||
                  fingerprintLaunchArgsSchema.safeParse([arg]).success
              )
            )
          }
          onClose={() => setOpen(false)}
          onApply={(lines) => setLaunchArgs(merge(lines))}
        />
      )}
    </Row>
  )
}

export function AdvancedSection() {
  const {
    catalog: { kernel },
  } = useEditor()
  const gecko = kernel.engine === 'gecko'
  const gpc = gecko && kernel.globalPrivacyControl
  return (
    <>
      {(kernel.doNotTrack ||
        gpc ||
        kernel.localNetwork ||
        kernel.developerTools ||
        kernel.tlsCustom) && (
        <EditorSection id="advanced" title="隐私与安全">
          {kernel.doNotTrack && (
            <PrivacySignalField path="privacy.do_not_track" label="Do Not Track" />
          )}
          {gpc && (
            <PrivacySignalField path="privacy.global_privacy_control" label="全局隐私控制（GPC）" />
          )}
          {kernel.localNetwork && <PortProtectionField />}
          {kernel.developerTools && <DeveloperToolsField />}
          {kernel.tlsCustom && <TlsField />}
        </EditorSection>
      )}
      {kernel.contentBlocking && (
        <EditorSection id="content" title="内容拦截">
          <ContentBlockField name="images" label="禁用图片" />
          <ContentBlockField name="media" label="禁用音视频" />
          <HostBlockField />
        </EditorSection>
      )}
      {!gecko && kernel.profileBadge && (
        <EditorSection id="badge" title="浏览器标识">
          <ProfileBadgeFields />
        </EditorSection>
      )}
      {!gecko && (
        <EditorSection id="launch" title="启动设置">
          <LaunchArgsField />
        </EditorSection>
      )}
    </>
  )
}
