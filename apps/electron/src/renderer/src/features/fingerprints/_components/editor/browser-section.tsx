import { ErrorToast } from '@/hooks/use-error-toast'
import { useEffect, useRef, useState } from 'react'
import { DownloadIcon, FolderOpenIcon, ShuffleIcon } from 'lucide-react'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { Spinner } from '@solipaw/ui/components/spinner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@solipaw/ui/components/select'
import { useLocale } from '@/i18n/locale-provider'
import { useBrowserKernel } from '@/hooks/use-browser-kernel'
import {
  fingerprintFormFactorOf,
  isFirefoxKernel,
  browserKernelMilestoneSchema,
  type LocalKernelCommand,
  type KernelFamily,
  type BrowserKernelOption,
  type FingerprintOs,
  fieldId,
  getIn,
  kernelVersionLabel,
  offersFirefoxInEditor,
  osName,
  platformVersionPath,
  platformVersions,
  browserVersionOptions,
  randomDesktopUserAgent,
  userAgentString,
  type UserAgent,
  desktopOs,
  deviceOses,
  draftOs,
  draftPhone,
  osMissingReasons,
  osRisk,
  osSupport,
  phonesFor,
  withOsDevice,
  withPhone,
} from '@solipaw/contracts'
import { EditorSection, Field, FieldMessage, ModeField, Row, useEditor, useEditorShell } from './fields'
import { KernelIcon } from '../kernel-icon'
import { OsIcon } from './os-icon'

const versionModes = [
  { value: 'kernel', label: '跟随内核' },
  { value: 'custom', label: '自定义' },
] as const

/** 声称的系统、系统版本写在哪，以及 UA 预览要用的值。 */
function useIdentity() {
  const { draft, catalog } = useEditor()
  const { platform, chromiumVersion } = catalog.kernel
  const userAgent = draft.user_agent as UserAgent | undefined
  const os = draftOs(draft, platform)
  // 手机的身份跟着机型，没有桌面的系统版本表。
  const desktop = desktopOs(os)
  const versionPath = platformVersionPath(os)
  return {
    os,
    desktop,
    versionPath,
    userAgent,
    platformVersion: getIn(draft, versionPath) as string | undefined,
    version: userAgent?.version ?? chromiumVersion,
    custom: userAgent?.custom,
    string: userAgent?.custom?.string ?? userAgentString(desktop ?? platform, userAgent?.version ?? chromiumVersion),
  }
}

/**
 * 开发版可经原生面板登记本机应用。已安装则读能力，未安装只选中，
 * 由用户点“下载内核”，装好后自动读它的能力换上（别处把它装好了也一样）。不弹确认框，也不自动下载。
 * 选中的版本没装好时可以编辑通用字段，设备等设置和保存需等能力就绪。
 */
export function KernelField({ localKernel }: { localKernel: ((command: LocalKernelCommand) => Promise<string | null>) | undefined }) {
  const { t } = useLocale()
  const firefoxTestingNotice = t('Firefox 仅供测试，当前版本尚不稳定，待后续更新。')
  const { state, kernel, catalog, kernelLoading, savedKernel, chooseKernel, disabled } = useEditorShell()
  const { states, prepare, cancel } = useBrowserKernel()
  const { loadKernels } = state
  const [options, setOptions] = useState<readonly BrowserKernelOption[] | null>(null)
  const [listState, setListState] = useState<'loading' | 'ready' | 'partial' | 'failed'>('loading')
  const [families, setFamilies] = useState<KernelFamily[]>([])
  const [last, setLast] = useState<Partial<Record<KernelFamily, string>>>({})
  /** 这里点的下载装好后重读一次版本列表（状态推送断开时也能知道装好了）。 */
  const [reload, setReload] = useState(0)
  /** 这个编辑器在等的下载：换了版本、关掉编辑器就不等了，下载在后台继续。 */
  const [waiting, setWaiting] = useState<string | null>(null)
  const waitingFor = useRef<AbortController | null>(null)
  const [failure, setFailure] = useState<{ action: 'download' | 'pick'; milestone: string; error: string } | null>(null)
  useEffect(() => () => waitingFor.current?.abort(), [])
  // 有版本装好后重读，让它变成已安装。
  const ready = Object.values(states)
    .filter((item) => item.status === 'ready')
    .map((item) => item.milestone)
    .sort()
    .join()
  useEffect(() => {
    let current = true
    loadKernels().then(
      (result) => {
        if (!current) return
        setListState(result.kernelListIncomplete ? 'partial' : 'ready')
        setOptions(result.kernels)
        setFamilies(result.localKernelFamilies ?? [])
      },
      () => {
        if (current) setListState('failed')
      }
    )
    return () => {
      current = false
    }
  }, [loadKernels, ready, reload])
  const firefox = isFirefoxKernel(kernel)
  const family = firefox ? 'firefox' : 'chromium'
  // 空目录仍可在开发版选择程序。类型占位仅在编辑器内存在，不能下载或保存。
  const hasVersion = browserKernelMilestoneSchema.safeParse(kernel).success
  const selected = options?.find((option) => option.milestone === kernel)
  const versions = (options ?? []).filter((option) => isFirefoxKernel(option.milestone) === firefox)
  const other = firefox ? 'chromium' : 'firefox'
  const alternatives = (options ?? []).filter((option) => isFirefoxKernel(option.milestone) !== firefox)
  const target = alternatives.find((option) => option.milestone === last[other])
    ?? alternatives.find((option) => option.available && option.installed)
    ?? alternatives.find((option) => option.available)
    ?? alternatives.find((option) => option.installed)
    ?? alternatives[0]
  const canOfferFirefox = Boolean(localKernel && offersFirefoxInEditor(families))
  const canSwitch = canOfferFirefox && Boolean(target || families.includes(other))
  const readOnlyFirefox = firefox && !canOfferFirefox
  const canPick = localKernel && families.includes(family)
  const draftCatalog = catalog?.kernel.revision === 'draft'
  const selectedInstalled = Boolean((catalog && !draftCatalog) || selected?.installed)
  const downloadable = selected?.available && !selected.local
  // 选中的版本装好了（这里下载的，或者别处装好的）还没有它的能力：读一次。读失败时不自动重试，下面有“重新读取”。
  const loadedFor = useRef<string | null>(null)
  useEffect(() => {
    if (readOnlyFirefox || (catalog && !draftCatalog) || kernelLoading || !selectedInstalled || loadedFor.current === kernel) return
    loadedFor.current = kernel
    chooseKernel(kernel, true)
  }, [readOnlyFirefox, catalog, draftCatalog, kernelLoading, selectedInstalled, kernel, chooseKernel])
  const stopWaiting = () => {
    waitingFor.current?.abort()
    waitingFor.current = null
    setWaiting(null)
  }
  const download = async (milestone: string) => {
    stopWaiting()
    const controller = new AbortController()
    waitingFor.current = controller
    setWaiting(milestone)
    setFailure(null)
    const result = await prepare(milestone, controller.signal)
    if (controller.signal.aborted) return
    waitingFor.current = null
    setWaiting(null)
    if (result.ok) setReload((count) => count + 1)
    else setFailure({ action: 'download', milestone, error: result.error })
  }
  const select = (milestone: string, installed: boolean) => {
    if (milestone === kernel) return
    stopWaiting()
    setFailure(null)
    loadedFor.current = null
    setLast((previous) => ({ ...previous, [family]: kernel }))
    chooseKernel(milestone, installed)
  }
  const changeLocal = async (command: LocalKernelCommand) => {
    if (!canPick) return
    setFailure(null)
    try {
      const milestone = await localKernel(command)
      if (!milestone) return
      if (command.action === 'reset') {
        setOptions(null)
        loadedFor.current = null
      } else loadedFor.current = milestone
      setReload((count) => count + 1)
    } catch (cause) {
      setFailure({ action: 'pick', milestone: kernel, error: cause instanceof Error ? cause.message : '无法读取此版本的内核' })
    }
  }
  const version = hasVersion ? kernelVersionLabel(kernel) : firefox ? 'Firefox' : 'Chromium'
  const live = states[kernel]
  const progress = live?.status === 'downloading' || live?.status === 'installing' ? live : undefined
  // 这里在等，或者别处有人在等（不是没人等的预下载）：显示进度；没人等的预下载照样可以点“下载内核”接上。
  const downloading = waiting === kernel || Boolean(progress && !progress.quiet)
  const error = failure?.action === 'download' && failure.milestone === kernel ? failure.error : live?.status === 'failed' ? live.error : ''
  const older = savedKernel && !firefox && !isFirefoxKernel(savedKernel) && Number(kernel.slice(1)) < Number(savedKernel.slice(1))
  const listStatus = listState === 'failed' || listState === 'partial' ? (
    <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs" role="status">
      <span>{t(listState === 'partial' ? '内核版本列表可能不完整' : '无法加载内核版本列表')}</span>
      <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" disabled={disabled}
        onClick={() => {
          setListState('loading')
          setReload(count => count + 1)
        }}>
        {t('重试加载')}
      </Button>
    </div>
  ) : listState === 'loading' && (
    <span className="text-muted-foreground flex items-center gap-2 text-xs" role="status">
      <Spinner />{t('正在加载内核版本…')}
    </span>
  )
  if (readOnlyFirefox) {
    return (
      <Row label="内核版本">
        <span className="text-sm">{version}</span>
        {listStatus}
        {options && (
          <p className="text-muted-foreground text-xs">{t('Firefox 内核暂仅在开发版中开放选择。')}</p>
        )}
      </Row>
    )
  }
  return (
    <Row label="内核版本" htmlFor={hasVersion ? 'fp-kernel-version' : undefined}>
      {!savedKernel && canSwitch && (
        <div className="bg-muted grid grid-cols-2 gap-1 rounded-lg p-1" role="group" aria-label={t('浏览器内核')}>
          {(['chromium', 'firefox'] as const).map((kind) => (
            <Button key={kind} type="button" variant="ghost" size="sm" aria-pressed={kind === family} disabled={disabled}
              title={kind === 'firefox' ? firefoxTestingNotice : undefined}
              className="aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
              onClick={() => kind !== family && select(target?.milestone ?? kind, Boolean(target?.installed))}>
              <KernelIcon firefox={kind === 'firefox'} />
              {kind === 'firefox' ? 'Firefox' : 'Chromium'}
              {kind === 'firefox' && (
                <Badge aria-hidden="true" variant="outline" className="border-warning/30 bg-warning/10 text-warning h-4 px-1.5 text-[0.6875rem]">
                  {t('测试')}
                </Badge>
              )}
            </Button>
          ))}
        </div>
      )}
      {hasVersion && (
        <div className="flex items-center gap-2">
          <Select value={kernel} disabled={disabled || !versions.length} onValueChange={(value) => {
            const option = versions.find((item) => item.milestone === value)
            if (option) select(option.milestone, option.installed)
          }}>
            <SelectTrigger id="fp-kernel-version" className="min-w-0 flex-1">
              <SelectValue>
                {kernelLoading ? <Spinner /> : <KernelIcon firefox={firefox} />}
                {version}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {versions.map((option) => {
                const item = states[option.milestone]
                const unavailable = !option.installed && !option.available && !option.local
                return (
                  <SelectItem key={option.milestone} value={option.milestone} disabled={unavailable}>
                    {kernelVersionLabel(option.milestone)}
                    <span className="text-muted-foreground flex items-center gap-1 text-xs">
                      {unavailable ? t('不可用') : option.local ? t(option.installed ? '本机调试' : '不可用') : option.installed ? t('已安装')
                        : item?.status === 'downloading' && !item.quiet ? `${Math.floor((item.received * 100) / item.total)}%`
                        : item?.status === 'installing' && !item.quiet ? <Spinner />
                        : <><DownloadIcon aria-hidden="true" className="size-3.5" />{t('未下载')}</>}
                    </span>
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
          {selectedInstalled && !kernelLoading && <span className="text-success shrink-0 text-xs">{t(selected?.local ? '本机调试' : '已安装')}</span>}
        </div>
      )}
      {listStatus}
      {savedKernel && canSwitch && (
        <p className="text-muted-foreground text-xs">{t('已保存的配置保留原内核类型。如需切换，请新建配置。')}</p>
      )}
      {canPick && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={disabled || downloading}
            onClick={() => void changeLocal({ action: 'choose', family })}>
            <FolderOpenIcon aria-hidden="true" />
            {t(selected?.local ? '更换本机程序' : '选择本机程序')}
          </Button>
          {selected?.local && (
            <Button type="button" variant="ghost" size="sm" disabled={disabled || downloading}
              onClick={() => void changeLocal({ action: 'reset', milestone: kernel })}>
              {t('恢复内置版本')}
            </Button>
          )}
        </div>
      )}
      {failure?.action === 'pick' && failure.milestone === kernel && <ErrorToast message={t(failure.error)} />}
      {draftCatalog && <p className="text-muted-foreground text-xs" role="status">{t('当前使用离线模板，配置可保存在本机。启动前需要安装并校验内核。')}</p>}
      {!draftCatalog && listState === 'ready' && options && hasVersion && !downloadable && !selectedInstalled && !kernelLoading && (
        <p className="text-muted-foreground text-xs">{t(selected?.local
          ? '本机内核不可用，请重新选择或恢复内置版本' : '此版本暂不可用，请选择其他版本')}</p>
      )}
      {!selectedInstalled && downloadable && (
        <div className="bg-muted/40 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-xs" role="status">
          <span className="text-muted-foreground min-w-0 flex-1">
            {!downloading
              ? t(draftCatalog ? '{version} 内核尚未下载' : '{version} 内核尚未下载。已有设置会保留，下载后才能校验并保存。', { version })
              : progress?.status === 'downloading'
                ? t('正在下载 {version} 内核：{percent}% · {received} / {total} MB', {
                    version,
                    percent: Math.floor((progress.received * 100) / progress.total),
                    received: megabytes(progress.received),
                    total: megabytes(progress.total),
                  })
                : progress?.status === 'installing'
                  ? t('正在安装 {version}，马上就好。', { version })
                  : t('正在准备下载 {version}…', { version })}
          </span>
          {downloading ? (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0 text-xs"
              onClick={() => {
                stopWaiting()
                void cancel(kernel)
              }}
            >
              {t('取消下载')}
            </Button>
          ) : (
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => void download(kernel)}>
              <DownloadIcon />
              {t(error ? '重新下载' : '下载内核')}
            </Button>
          )}
        </div>
      )}
      {selectedInstalled && !catalog && !kernelLoading && (
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" role="status">
          <span>{t('无法读取此版本的内核')}</span>
          <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => chooseKernel(kernel, true)}>
            {t('重新读取')}
          </Button>
        </div>
      )}
      {downloadable && error && !downloading && !selectedInstalled && (
        <p className="text-destructive text-xs">{t('{version} 下载失败：{error}', { version, error: t(error) })}</p>
      )}
      {firefox && (
        <p className="text-muted-foreground text-xs leading-relaxed">
          <span className="text-warning">{firefoxTestingNotice}</span>{' '}
          {t('浏览器数据保存在本机独立目录，不同步。Firefox 配置不支持 Chrome 扩展。')}
        </p>
      )}
      {older && (
        <p className="text-warning text-xs">
          {t(
            '这个配置保存时用的是 Chrome {saved}。浏览器数据被较新的版本打开过后，换成更早的版本可能打不开原来的数据（登录状态等）。',
            { saved: savedKernel.slice(1) }
          )}
        </p>
      )}
    </Row>
  )
}
const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024)

/**
 * 一个配置只声称一个系统，按桌面和手机分组单选（参考 AdsPower 的系统选项）。内核所在的系统之外，
 * 也可以声称别的桌面系统和手机：内核按自定义身份改 UA、navigator.platform 和 UA-CH，手机再按机型模拟屏幕和触控；
 * 换系统时整台设备（GPU、CPU、内存、屏幕、字体）一起换成那个系统的（`withOsDevice`），其余各项是推荐值。
 * 选了别的系统就在下面用琥珀色写明可能被识别（`osRisk`）。内核或数据确实做不到的系统不能选，逐个写出缺的是哪一条
 * （`osSupport`）；旧配置里已经声称的照样显示。
 */
function OsField() {
  const { t } = useLocale()
  const { draft, changeDevice, catalog } = useEditor()
  const os = draftOs(draft, catalog.kernel.platform)
  const risk = osRisk(catalog, os)
  const systems = deviceOses(catalog)
  const missing = systems.flatMap((value) => {
    const other = osSupport(catalog, value)
    return other.status === 'unavailable' ? [{ value, missing: other.missing }] : []
  })
  return (
    <ModeField
      path="os"
      label="操作系统"
      value={os}
      options={systems.map((value) => ({
        value,
        label: osName[value],
        icon: <OsIcon os={value} />,
        group: catalog.kernel.engine === 'gecko' ? undefined : fingerprintFormFactorOf(value) === 'mobile' ? '手机' : '桌面',
        disabled: value !== os && osSupport(catalog, value).status === 'unavailable',
      }))}
      onChange={(next: FingerprintOs) => changeDevice(withOsDevice(draft, catalog, next))}
    >
      {risk && <p className="text-warning text-xs">{t(risk, { build: osName[catalog.kernel.platform] })}</p>}
      {missing.length > 0 && (
        <ul className="text-muted-foreground space-y-0.5 text-xs">
          {missing.map((item) => (
            <li key={item.value}>
              {t('{os}：{reason}，暂不能选。', { os: osName[item.value], reason: t(osMissingReasons[item.missing]) })}
            </li>
          ))}
        </ul>
      )}
    </ModeField>
  )
}

/**
 * 手机的机型：整台换掉（身份、屏幕、显卡、CPU、内存、字体），代理和地区保持。旧配置的机型对不上目录时
 * 显示“当前配置”，不悄悄改掉。
 */
function PhoneField() {
  const { t } = useLocale()
  const { draft, changeDevice, catalog, disabled } = useEditor()
  const { os, desktop } = useIdentity()
  if (desktop) return null
  const phones = phonesFor(catalog, os)
  const current = draftPhone(draft, catalog)
  return (
    <Row label="机型" htmlFor="fp-phone">
      <Select
        value={current?.id ?? ''}
        disabled={disabled || osSupport(catalog, os).status === 'unavailable'}
        onValueChange={(id) => changeDevice(withPhone(draft, catalog, phones.find((phone) => phone.id === id)))}
      >
        <SelectTrigger id="fp-phone" className="w-full">
          <SelectValue>{current ? phoneTitle(current) : t('当前配置')}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {phones.map((phone) => (
            <SelectItem key={phone.id} value={phone.id}>
              {phoneTitle(phone)}
              <span className="text-muted-foreground text-xs">{phoneScreen(phone)}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Row>
  )
}
type Phone = ReturnType<typeof phonesFor>[number]
/** 机型名：Android 取 UA-CH 的型号，iPhone 没有 UA-CH，取模板 ID（`iphone-15-pro`）。 */
const modelName = (id: string) =>
  id
    .split('-')
    .map((word) => (word === 'iphone' ? 'iPhone' : /^(se|xr)$/.test(word) ? word.toUpperCase() : word[0]!.toUpperCase() + word.slice(1)))
    .join(' ')
export const phoneTitle = (phone: Phone) =>
  phone.device.user_agent?.custom?.hints?.model || phone.modelIds.map(modelName).join(' / ')
const phoneScreen = (phone: Phone) =>
  `${phone.device.display?.width}×${phone.device.display?.height} @${phone.device.display?.device_scale_factor}x`

/** 列表里没有的值（设备模板带来的、旧配置里的）也作为一项显示，不悄悄改掉。随机换在 User Agent 那一行。 */
function PlatformVersionField() {
  const { t } = useLocale()
  const { set, disabled, errors } = useEditor()
  const { os, desktop, versionPath: path, platformVersion: current, custom } = useIdentity()
  if (!desktop || custom) return null
  const known = platformVersions[desktop]
  // Linux 的 Chrome 不报系统版本。
  if (!known.length && !current) return null
  const options =
    current && !known.some((item) => item.value === current)
      ? [{ value: current, label: `${osName[os]} ${current}` }, ...known]
      : known
  const selected = options?.find((item) => item.value === current)
  return (
    <Field path={path} label="系统版本">
      <Select
        value={current ?? ''}
        disabled={disabled}
        onValueChange={(value) => set(path, value || undefined)}
      >
        <SelectTrigger id={fieldId(path)} aria-invalid={Boolean(errors[path])} className="w-full">
          <SelectValue>{selected?.label ?? t('这台电脑的系统版本')}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
              <span className="text-muted-foreground text-xs">{item.value}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

/**
 * 省略时用内核自己的版本；切到自定义时沿用内核版本，对不上内核时提示写在下面。
 * iPhone 不发 UA-CH，没有完整版本可写（Safari 的版本跟着 iOS 写在 UA 里）。
 */
function BrowserVersionField() {
  const { t } = useLocale()
  const { draft, set, catalog, disabled, errors } = useEditor()
  const identity = useIdentity()
  const engine = catalog.kernel.chromiumVersion
  const path = 'user_agent.version'
  const version = getIn(draft, path) as string | undefined
  const [editing, setEditing] = useState(false)
  if ((identity.desktop && identity.custom) || identity.custom?.client_hints === 'none') return null
  const custom = editing || version !== undefined
  return (
    <ModeField
      path={path}
      label="浏览器版本"
      value={custom ? 'custom' : 'kernel'}
      options={versionModes}
      onChange={(next) => {
        setEditing(next === 'custom')
        set(path, next === 'custom' ? engine : undefined)
      }}
    >
      {custom && (
        <Input
          aria-label={t('浏览器版本')}
          aria-invalid={Boolean(errors[path])}
          value={version ?? ''}
          placeholder={engine}
          disabled={disabled}
          className="font-mono"
          onChange={(event) => set(path, event.target.value.trim() || undefined)}
        />
      )}
    </ModeField>
  )
}

/** 精简后的 UA 只有大版本，系统版本和完整版本在 UA-CH 里，两者一起显示；随机换同时换这两项。 */
function UserAgentField() {
  const { t } = useLocale()
  const { set, catalog, disabled } = useEditor()
  const { os, desktop, userAgent, platformVersion, version, custom, string } = useIdentity()
  const hints =
    custom?.client_hints === 'none'
      ? t('不发 UA-CH')
      : `UA-CH: ${osName[os]} ${platformVersion ?? ''}${custom?.hints?.model ? ` · ${custom.hints.model}` : ''} · Chrome ${version}`
  return (
    <Row label="User Agent">
      <div className="flex min-w-0 items-start gap-1.5">
        <div className="bg-muted/40 min-w-0 flex-1 space-y-1 rounded-lg border px-3 py-2">
          <p aria-label={t('User Agent')} className="font-mono text-xs break-all select-all">
            {string}
          </p>
          <p className="text-muted-foreground text-xs">{hints}</p>
        </div>
        {desktop && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t('换一个 UA')}
            title={t('随机更换系统版本和浏览器完整版本，保留设备和指纹种子')}
            disabled={disabled || (!custom && !platformVersions[desktop].length &&
              !browserVersionOptions(catalog.kernel.chromiumVersion, version).length)}
            onClick={() => set('user_agent', randomDesktopUserAgent(userAgent, desktop, catalog.kernel.chromiumVersion))}
          >
            <ShuffleIcon />
          </Button>
        )}
      </div>
      <FieldMessage paths={['user_agent']} />
    </Row>
  )
}

export function BrowserSection() {
  const { catalog } = useEditor()
  if (catalog.kernel.engine === 'gecko') return (
    <EditorSection id="browser" title="浏览器与系统">
      <OsField />
    </EditorSection>
  )
  return (
    <EditorSection id="browser" title="浏览器与系统">
      <OsField />
      <PhoneField />
      <PlatformVersionField />
      <BrowserVersionField />
      <UserAgentField />
    </EditorSection>
  )
}
