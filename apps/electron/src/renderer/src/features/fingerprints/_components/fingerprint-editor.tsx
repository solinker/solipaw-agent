import { useAccount } from '@/providers/account-provider'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import {
  CHROMIUM_KERNEL,
  chromiumGraphicsProblem,
  fingerprintProfileSchema,
  fingerprintLaunchArgsSchema,
  isProfileBadgeArg,
  fingerprintStartupOf,
  fingerprintSyncItems,
  fingerprintSyncOf,
  isFirefoxKernel,
  profileExitKey,
  profileKernelOf,
  type FingerprintCatalog,
  type LocalKernelCommand,
  type FingerprintExtension,
  type FingerprintProfile,
  type FingerprintRegionField,
  type FingerprintSyncItem,
  type ProxyPoolRef,
  fieldId,
  getIn,
  issuesByPath,
  normalizeDraft,
  openIssues,
  setIn,
  type CheckedFields,
  type FingerprintDraft,
  milestoneOf,
  withEngine,
  draftHasDevice,
  draftOs,
  newKernelOptions,
  osSupport,
  randomDevice,
  withInitialDevice,
  withOsDevice,
} from '@solipaw/contracts'
import type { FingerprintBrowserActivity } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { toast } from '@solipaw/ui/components/toast'
import { Input } from '@solipaw/ui/components/input'
import { Textarea } from '@solipaw/ui/components/textarea'
import { Sheet, SheetHeader, SheetTitle, SheetFooter } from '@solipaw/ui/components/sheet'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '@solipaw/ui/components/alert-dialog'
import { useLocale } from '@/i18n/locale-provider'
import { useAnimatedSheet } from '@/components/floating-sheet'
import { EditorSheetContent, SecondaryPanelVisible } from '@/components/secondary-panel'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'
import {
  categoryOfPath,
  changedCategories,
  muteArg,
  fingerprintCategories,
  type FingerprintCategory,
} from '../_lib/fingerprint-categories'
import {
  cookieChange,
  cookiesEdited,
  emptyCookieDraft,
  parseCookieText,
  type CookieDraft,
} from '../_lib/fingerprint-cookies'
import { identityWarnings } from '../_lib/fingerprint-warnings'
import { replaceDevice } from '../_lib/device-change'
import { useDeviceChange } from '../_hooks/use-device-change'
import { useProxyPool } from '../../_hooks/use-proxy-pool'
import { emptyProxySource, proxySelectionProblem } from '../_lib/proxy-selection'
import { ManualProxyPanel, type ProxyDraft } from './proxy-fieldset'
import { useProxyChoice } from './proxy-source-fields'
import { QuickDevice, QuickNetwork, DetailLink } from './editor/common-fields'
import { errorToast, useErrorToast } from '@/hooks/use-error-toast'
import { useFingerprintSave } from '../_hooks/use-fingerprint-save'
import { EditorProvider, EditorSection, FieldMessage, Row, type EditorValue } from './editor/fields'
import { ProxySection, RegionSection } from './editor/identity-sections'
import { DeviceSection } from './editor/device-sections'
import { BrowserSection, KernelField } from './editor/browser-section'
import { AdvancedSection, MuteField } from './editor/advanced-section'
import { CategoryNav, categoryMeta } from './editor/category-nav'
import { SyncSection } from './editor/sync-section'
import { CookieSection } from './editor/cookie-section'
import { ExtensionSection } from './editor/extension-section'
import { StartupField, startupDraftOf, startupOf, type StartupDraft } from './editor/startup-field'

function EditorPage({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  return (
    <SecondaryPanelVisible value={!hidden}>
      <div hidden={hidden} className="space-y-5">{children}</div>
    </SecondaryPanelVisible>
  )
}

function firstIssue(issues: Readonly<Record<string, string>>) {
  const paths = Object.keys(issues)
  for (const page of fingerprintCategories) {
    const path = paths.find((item) => categoryOfPath(item) === page)
    if (path) return path
  }
}

/**
 * 使用已安装的内核能力，或本地工作空间的离线编辑模板。后者只支持保存，启动时仍须真实内核。
 * 在“内核版本”里换了版本时，编辑器自己读那个版本的能力。
 * 保存时发现配置已在别处改过（版本冲突），提示关闭后重新打开，不在编辑器里合并。
 */
export function FingerprintEditor({
  initial,
  catalog: initialCatalog,
  initialSection,
  phase,
  retrySync,
  isNew,
  state,
  returnFocus,
  onClose,
  onSaved,
}: {
  initial: FingerprintProfile
  catalog: FingerprintCatalog | null
  phase?: FingerprintBrowserActivity['phase'] | undefined
  retrySync?: { open: () => void; disabled: boolean; conflict: boolean }
  /** 打开后先显示这个分类（从扩展中心“打开配置”过来时是 `extensions`）。 */
  initialSection?: FingerprintCategory | undefined
  isNew: boolean
  state: BrowserSettingsState
  returnFocus: RefObject<HTMLButtonElement | null>
  onClose: () => void
  onSaved: (profile: FingerprintProfile) => void
}) {
  const cloud = useAccount().location === 'cloud'
  const { t, locale } = useLocale()
  const [name, setName] = useState(initial.name)
  const [showRemark, setShowRemark] = useState(Boolean(initial.remark))
  const [remark, setRemark] = useState(initial.remark ?? '')
  const [ipMatch, setIpMatch] = useState<readonly FingerprintRegionField[]>(initial.ipMatch ?? [])
  const [launchArgs, setLaunchArgs] = useState<readonly string[]>(initial.launchArgs ?? [])
  const initialSync: readonly FingerprintSyncItem[] = cloud ? fingerprintSyncOf(initial) : []
  const [sync, setSync] = useState<readonly FingerprintSyncItem[]>(initialSync)
  const [startup, setStartup] = useState<StartupDraft>(
    startupDraftOf(fingerprintStartupOf(initial))
  )
  const [extensions, setExtensions] = useState<readonly FingerprintExtension[]>(
    initial.extensions ?? []
  )
  const [proxyPool, setProxyPool] = useState<ProxyPoolRef | undefined>(initial.proxyPool)
  const proxies = useProxyPool()
  const poolProblem = proxySelectionProblem(proxyPool, proxies)
  const emptySource = emptyProxySource(proxyPool, proxies)
  const [draft, setDraft] = useState<FingerprintDraft>(initial.config)
  const device = useDeviceChange(draft, setDraft, isNew)
  /** 和它比哪些分类改过：新配置的内核装好后自动生成的设备不算用户的修改。 */
  const [base, setBase] = useState(initial)
  const [catalog, setCatalog] = useState(initialCatalog)
  const [kernel, setKernel] = useState(initial.kernel)
  const firefox = isFirefoxKernel(kernel)
  const showMute = !firefox
  // Chromium 按大版本更新 UA。Firefox ESR 和正式版的配置能力不同，各保留一份草稿。
  const engineDrafts = useRef(
    new Map<
      string,
      {
        base: FingerprintProfile
        draft: FingerprintDraft
        sync: readonly FingerprintSyncItem[]
        launchArgs: readonly string[]
        extensions: readonly FingerprintExtension[]
        ipMatch: readonly FingerprintRegionField[]
      }
    >()
  )
  const [versionReset, setVersionReset] = useState(false)
  const [kernelLoading, setKernelLoading] = useState(false)
  const [proxyPassword, setProxyPassword] = useState('')
  // 已保存的 Cookie 不回到页面：这里只有新粘贴的内容和“清空”。
  const [cookieDraft, setCookieDraft] = useState<CookieDraft>(emptyCookieDraft)
  const cookieParse = useMemo(
    () => parseCookieText(cookieDraft.text, cookieDraft.site),
    [cookieDraft.text, cookieDraft.site]
  )
  const [checked, setChecked] = useState<CheckedFields | null>(null)
  const [confirmingClose, setConfirmingClose] = useState(false)
  // 关闭动画：关闭都走 `sheet.close`，收起动画播完才调 `onClose`。
  const sheet = useAnimatedSheet(onClose)
  const {
    saving,
    error: localError,
    setError: setLocalError,
    save,
  } = useFingerprintSave({
    state,
    originalSeed: isNew ? undefined : initial.config.seed,
    onSaved,
    onClose: sheet.close,
  })
  // 编辑器打开时错误归它提示。
  useErrorToast(localError || state.error)
  const confirmationCancel = useRef<HTMLButtonElement | null>(null)
  const confirmationFocus = useRef<HTMLElement | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const changed = useMemo(
    () =>
      changedCategories(
        {
          name: name.trim(),
          remark: remark.trim(),
          ipMatch,
          launchArgs,
          kernel,
          sync,
          startup: startupOf(startup, firefox),
          extensions,
          proxyPool,
          config: draft,
        },
        base,
        proxyPassword,
        cookiesEdited(cookieDraft)
      ),
    [
      name,
      remark,
      ipMatch,
      launchArgs,
      kernel,
      firefox,
      sync,
      startup,
      extensions,
      proxyPool,
      draft,
      base,
      proxyPassword,
      cookieDraft,
    ]
  )
  const values = useMemo(
    () => ({
      ...Object.fromEntries(
        launchArgs.filter(isProfileBadgeArg).map((arg) => [arg.split('=', 1)[0], arg])
      ),
      ...setIn(draft, 'proxy.password', proxyPassword || undefined),
      name,
      remark,
      ipMatch,
      launchArgs,
      proxyPool,
      startup,
      cookies: cookieDraft,
    }),
    [draft, proxyPassword, name, remark, ipMatch, launchArgs, proxyPool, startup, cookieDraft]
  )
  const errors = useMemo(() => (checked ? openIssues(checked, values) : {}), [checked, values])
  const invalid = new Set(Object.keys(errors).map(categoryOfPath))
  if (poolProblem && !emptySource) invalid.add('network')
  const warnings = useMemo(
    () => (catalog ? identityWarnings(draft, catalog) : []),
    [draft, catalog]
  )
  // 出口按代理地址和账号记在 core：检测过或者用这个代理启动过就有，代理一改就换成另一条记录。代理配置里的代理按它的 id 记，
  // 分组启动时才挑，没有可预览的出口。
  const exitKey = profileExitKey({ proxyPool, config: draft as FingerprintProfile['config'] })
  const localExit = exitKey ? state.exits[exitKey] : undefined
  const poolExit =
    proxyPool?.kind === 'proxy'
      ? proxies.entries.find((entry) => entry.id === proxyPool.id)?.exit
      : null
  const exit =
    poolExit && (!localExit || poolExit.checkedAt > localExit.checkedAt)
      ? poolExit
      : (localExit ?? null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<FingerprintCategory>(
    ((!cloud || firefox) && initialSection === 'sync') || (firefox && initialSection === 'extensions')
      ? 'common'
      : (initialSection ?? 'common')
  )
  const { loadFingerprint } = state
  const [dataStatus, setDataStatus] = useState<Awaited<ReturnType<typeof loadFingerprint>> | null>()
  const syncing = phase === 'uploading' || phase === 'syncing'
  const needsSyncIssue =
    !isNew && active === 'sync' && (phase === 'retry' || Boolean(retrySync?.conflict))
  const needsCookieCheck = !isNew && active === 'data' && Boolean(initial.cookies)
  const needsDataStatus =
    (needsSyncIssue || needsCookieCheck) && !syncing && phase !== 'starting' && phase !== 'closing'
  useEffect(() => {
    if (!needsDataStatus) return
    let current = true
    setDataStatus(undefined)
    void loadFingerprint(initial.id).then(
      (record) => {
        if (current) setDataStatus(record)
      },
      () => {
        if (current) setDataStatus(null)
      }
    )
    return () => {
      current = false
    }
  }, [needsDataStatus, initial.id, loadFingerprint])
  const [focusPath, setFocusPath] = useState('')
  const selectPage = (page: FingerprintCategory) => {
    setActive(page)
    viewportRef.current?.scrollTo({ top: 0 })
  }
  const showProblem = (path: string) => {
    if (path === 'remark') setShowRemark(true)
    selectPage(categoryOfPath(path))
    setFocusPath(path)
  }
  useLayoutEffect(() => {
    if (!focusPath) return
    const id =
      focusPath === 'name'
        ? 'fingerprint-name'
        : focusPath === 'remark'
          ? 'fingerprint-remark'
          : fieldId(focusPath)
    // 二级面板关闭时，先把焦点移到能处理该错误的编辑按钮。
    const control =
      formRef.current?.querySelector<HTMLElement>(
        `[data-issue-paths~="${CSS.escape(focusPath)}"]`
      ) ?? document.getElementById(id)
    if (control && formRef.current?.contains(control)) {
      control.focus()
      if (control.hasAttribute('data-issue-paths')) control.click()
    }
    setFocusPath('')
  }, [focusPath])
  const dirty = changed.size > 0
  const locked = state.busy || saving
  const needsRepair = firefox && Boolean(extensions.length || sync.length || launchArgs.length)
  const canSubmit =
    !locked &&
    state.available &&
    !kernelLoading &&
    Boolean(catalog && !needsRepair && !poolProblem && !device.pending)
  const disabled = locked || kernelLoading || !state.available

  useEffect(() => {
    if (!dirty && !locked) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, locked])
  const clearMessages = () => {
    setLocalError('')
    state.clearError()
  }
  const requestClose = () => {
    if (locked) return
    if (dirty) {
      confirmationFocus.current = document.activeElement as HTMLElement | null
      setConfirmingClose(true)
    } else sheet.close()
  }
  const changeDevice = (next: FingerprintDraft) => {
    device.request(next)
    clearMessages()
  }
  /**
   * 换内核版本。装好的先读这个版本的能力和设备目录，读到了再切换，浏览器版本跟着新的大版本改（见 `withEngine`）；
   * 未安装也先切换启动参数、同步和扩展，下载后才按能力生成新设备。已有配置不补写新默认值。
   */
  const chooseKernel = async (milestone: string, installed: boolean, reload = false) => {
    if (!isNew && isFirefoxKernel(initial.kernel) !== isFirefoxKernel(milestone)) return
    if (installed && !reload && catalog && catalog.kernel.revision !== 'draft' && milestone === milestoneOf(catalog)) {
      setKernel(milestone)
      return
    }
    setKernelLoading(true)
    try {
      const next = installed || (!cloud && milestone === CHROMIUM_KERNEL) ? await state.loadCatalog(milestone) : null
      setCatalog(next)
      setKernel(milestone)
      const target = isFirefoxKernel(milestone) ? milestone : 'chromium'
      const source = base.kernel && isFirefoxKernel(base.kernel) ? base.kernel : 'chromium'
      if (isNew && source !== target) {
        engineDrafts.current.set(source, { base, draft, sync, launchArgs, extensions, ipMatch })
        const previous = engineDrafts.current.get(target)
        const defaults = newKernelOptions(milestone)
        const empty = { seed: draft.seed, local_network: { mode: 'native' as const } }
        const saved = previous?.draft ?? empty
        // 第一次切换引擎只沿用可用的目标系统。硬件、身份和启动项均由新内核生成；切回时恢复各自草稿。
        const os = catalog && draftOs(draft, catalog.kernel.platform)
        const generated = next ? withInitialDevice(saved, next) : saved
        const restored =
          !previous &&
          next &&
          os &&
          os !== next.kernel.platform &&
          osSupport(next, os).status === 'cross'
            ? withOsDevice(generated, next, os)
            : next
              ? withEngine(generated, next.kernel.chromiumVersion)
              : generated
        const updated = setIn({ ...restored, seed: draft.seed }, 'proxy', draft.proxy)
        setSync(cloud ? previous?.sync ?? defaults.sync : [])
        setLaunchArgs(previous?.launchArgs ?? defaults.launchArgs)
        setIpMatch(previous?.ipMatch ?? defaults.ipMatch)
        setExtensions(previous?.extensions ?? [])
        setVersionReset(false)
        setDraft(updated)
        device.changeKernel(next?.kernel.chromiumVersion ?? '', updated)
        setBase(
          previous?.base ?? {
            ...base,
            ...defaults,
            kernel: milestone,
            config: restored as FingerprintProfile['config'],
          }
        )
      } else if (!next) {
        clearMessages()
        return
      } else if (!isNew || draftHasDevice(draft)) {
        const updated = withEngine(draft, next.kernel.chromiumVersion)
        setDraft(updated)
        setVersionReset(
          Boolean(getIn(draft, 'user_agent.version') && !getIn(updated, 'user_agent.version'))
        )
        device.changeKernel(next.kernel.chromiumVersion)
      } else {
        const generated = withInitialDevice(draft, next)
        setDraft(generated)
        device.changeKernel(next.kernel.chromiumVersion, generated)
        setBase((current) => ({
          ...current,
          config: setIn(
            replaceDevice(current.config, generated),
            'network_info',
            generated.network_info
          ) as FingerprintProfile['config'],
        }))
      }
      clearMessages()
    } catch (cause) {
      toast.add({
        ...errorToast,
        title: t('无法读取此版本的内核'),
        description: t(cause instanceof Error ? cause.message : '读取内核能力失败'),
      })
    } finally {
      setKernelLoading(false)
    }
  }
  const localKernel = async (command: LocalKernelCommand) => {
    setKernelLoading(true)
    try {
      const milestone = await state.localKernel(command)
      if (!milestone) return null
      // 同版本也必须重新读取；如果替换后无法读能力，不允许用过期目录保存。
      setCatalog(null)
      setKernel(milestone)
      if (command.action === 'choose') await chooseKernel(milestone, true, true)
      return milestone
    } finally {
      setKernelLoading(false)
    }
  }
  /** 表单内容按保存的格式校验；不通过时把错误标到字段上。 */
  const parseProfile = () => {
    setChecked(null)
    setLocalError('')
    const parsed = fingerprintProfileSchema.safeParse({
      ...initial,
      name,
      remark: remark.trim() || undefined,
      ipMatch,
      launchArgs: launchArgs.length ? launchArgs : undefined,
      kernel,
      // 一直写明，不靠省略表示默认：以后改默认值时已有的配置不跟着变。
      sync: fingerprintSyncItems.filter((item) => sync.includes(item)),
      startup: startupOf(startup, firefox),
      extensions: extensions.length ? extensions : undefined,
      proxyPool,
      config: normalizeDraft(draft),
    })
    const issues: Record<string, string> = parsed.success ? {} : issuesByPath(parsed.error.issues)
    // 标识有独立输入框。避免把标识错误定位到不展示这些参数的启动参数面板。
    if (issues.launchArgs && catalog?.kernel.profileBadge) {
      for (const arg of launchArgs.filter(isProfileBadgeArg)) {
        const result = fingerprintLaunchArgsSchema.safeParse([arg])
        if (!result.success) {
          delete issues.launchArgs
          issues[arg.split('=', 1)[0]!] = result.error.issues[0]!.message
        }
      }
    }
    if (parsed.success && catalog) {
      const problem = chromiumGraphicsProblem(parsed.data.config, catalog.kernel)
      if (problem) issues[problem.path] = problem.message
    }
    const credential = draft.proxy as { username?: string; credentialId?: string } | undefined
    if (credential?.username && !credential.credentialId && !proxyPassword)
      issues['proxy.password'] = '请填写代理密码'
    if (cookieParse?.ok === false) issues.cookies = cookieParse.error.message
    const count = Object.keys(issues).length
    if (parsed.success && !count) return parsed.data
    setChecked({ issues, values })
    const first = firstIssue(issues)
    if (first) showProblem(first)
    toast.add({
      ...errorToast,
      title: t('有 {count} 项需要修改', { count }),
      description: t(first ? (issues[first] ?? '') : ''),
    })
    return null
  }
  const editor: EditorValue = {
    draft,
    catalog,
    kernel: profileKernelOf(kernel),
    kernelLoading,
    savedKernel: isNew ? undefined : profileKernelOf(initial.kernel),
    savedId: isNew ? undefined : initial.id,
    chooseKernel: (milestone, installed) => void chooseKernel(milestone, installed),
    errors,
    warnings,
    disabled,
    state,
    ipMatch,
    exit,
    setMatched: (field, matched) =>
      setIpMatch((current) =>
        matched ? [...new Set([...current, field])] : current.filter((item) => item !== field)
      ),
    launchArgs,
    setLaunchArgs: (args) => {
      setLaunchArgs(args)
      clearMessages()
    },
    changeDevice,
    set: (path, value) => {
      if (categoryOfPath(path) === 'device') device.edited()
      setDraft((current) => setIn(current, path, value))
      clearMessages()
    },
    replace: (next) => {
      device.edited()
      setDraft(next)
      clearMessages()
    },
  }
  // 常用和网络两处都可打开同一份手动代理草稿。
  const [proxyPage, setProxyPage] = useState<FingerprintCategory>()
  const selection = useProxyChoice(
    proxyPool,
    draft.proxy as ProxyDraft | undefined,
    proxyPassword,
    (pool, manual) => {
      setProxyPool(pool)
      setProxyPassword(manual?.password ?? '')
      editor.set('proxy', manual?.proxy)
    },
    () => setProxyPage(active)
  )
  const firstError = firstIssue(errors)
  const changedTitles = fingerprintCategories
    .filter((id) => changed.has(id))
    .map((id) => t(categoryMeta[id].title))
  const waiting = (
    <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-sm">
      {t('内核就绪后可编辑这些设置，已有修改会保留。')}
      <DetailLink label="选择内核" onClick={() => selectPage('common')} />
    </div>
  )
  const saveProfile = (profile: FingerprintProfile) =>
    save(
      profile,
      proxyPassword || undefined,
      cookieChange(cookieDraft, cookieParse)
    )
  const sessionSync = !firefox && sync.includes('session')
  const sessionHint =
    startup.mode === 'restore'
      ? sessionSync
        ? '同步完成后，即使换了电脑，也会尝试恢复上次的标签页。'
        : '数据准备好后，尝试恢复这台电脑上次打开的标签页。'
      : sessionSync
        ? '要自动恢复已同步的标签页，请选择“继续上次”。'
        : ''
  return (
    <Sheet
      open={sheet.open}
      onOpenChange={(open) => !open && requestClose()}
      onOpenChangeComplete={sheet.onOpenChangeComplete}
    >
      <EditorSheetContent
        width="42rem"
        initialFocus={initialSection ? false : nameRef}
        finalFocus={returnFocus}
        showCloseButton={!locked}
      >
        <SheetHeader className="border-b pr-12">
          <SheetTitle>{t(isNew ? '新建配置' : '编辑配置')}</SheetTitle>
        </SheetHeader>
        <form
          ref={formRef}
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={async (event) => {
            event.preventDefault()
            if (!canSubmit) return
            // 已有配置没有改动：直接关闭，不写盘。
            if (!isNew && !dirty) return sheet.close()
            const profile = parseProfile()
            if (!profile) return
            await saveProfile(profile)
          }}
        >
          <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
            <CategoryNav
              active={active}
              firefox={firefox}
              cloud={cloud}
              invalid={invalid}
              changed={changed}
              onSelect={selectPage}
            />
            <ScrollArea
              viewportRef={viewportRef}
              className="min-h-0 min-w-0 flex-1"
              contentClassName="space-y-5 px-4 py-4 sm:px-6"
            >
              <EditorProvider value={editor}>
                {proxyPage && (
                  <SecondaryPanelVisible value={active === proxyPage}>
                    <ManualProxyPanel
                      initial={selection.initial}
                      state={state}
                      fingerprintId={editor.savedId}
                      disabled={disabled}
                      onApply={selection.apply}
                      onClose={() => setProxyPage(undefined)}
                    />
                  </SecondaryPanelVisible>
                )}
                <EditorPage hidden={active !== 'common'}>
                  <EditorSection
                    id="basics"
                    title="基础"
                    action={
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto p-0 text-xs"
                        aria-expanded={showRemark}
                        onClick={() => setShowRemark(!showRemark)}
                      >
                        {t(showRemark ? '收起备注' : '添加备注')}
                      </Button>
                    }
                  >
                    <Row label="名称" htmlFor="fingerprint-name">
                      <Input
                        ref={nameRef}
                        id="fingerprint-name"
                        required
                        maxLength={100}
                        value={name}
                        onChange={(event) => {
                          setName(event.target.value)
                          clearMessages()
                        }}
                        disabled={disabled}
                        aria-invalid={Boolean(errors.name)}
                      />
                      <FieldMessage paths={['name']} />
                    </Row>
                    {showRemark && (
                      <Row label="备注" htmlFor="fingerprint-remark">
                        <Textarea
                          id="fingerprint-remark"
                          maxLength={500}
                          value={remark}
                          disabled={disabled}
                          className="min-h-10"
                          onChange={(event) => {
                            setRemark(event.target.value)
                            clearMessages()
                          }}
                        />
                      </Row>
                    )}
                  </EditorSection>
                  <EditorSection id="environment" title="浏览器">
                    <KernelField localKernel={localKernel} />
                    {needsRepair && catalog && (
                      <div className="bg-muted/40 space-y-2 rounded-lg border p-3 text-xs">
                        <p>{t('此配置保留了 Firefox 不支持的 Chromium 设置，请移除后再保存。')}</p>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={disabled}
                          onClick={() => {
                            setExtensions([])
                            setSync([])
                            setLaunchArgs([])
                            clearMessages()
                          }}
                        >
                          {t('移除同步、扩展和启动参数')}
                        </Button>
                      </div>
                    )}
                    {catalog && versionReset && !getIn(draft, 'user_agent.version') && (
                      <p className="text-muted-foreground text-xs" role="status">
                        {t('浏览器版本已改为跟随新内核')}
                      </p>
                    )}
                    {catalog && (
                      <QuickDevice
                        manualScreen={device.manualScreen}
                        onOpen={() => selectPage('device')}
                      />
                    )}
                  </EditorSection>
                  <EditorSection id="quick-network" title="网络">
                    <QuickNetwork
                      proxies={proxies}
                      pool={proxyPool}
                      onChoose={selection.choose}
                      onOpen={() => selectPage('network')}
                    />
                  </EditorSection>
                  <EditorSection id="startup" title="启动">
                    <StartupField
                      firefox={firefox}
                      hint={sessionHint}
                      value={startup}
                      onChange={(next) => {
                        setStartup(next)
                        clearMessages()
                      }}
                    />
                    {showMute && <MuteField />}
                  </EditorSection>
                </EditorPage>
                <EditorPage hidden={active !== 'device'} key={device.revision}>
                  {catalog ? (
                    <>
                      <BrowserSection />
                      <DeviceSection
                        onRandomize={() => changeDevice(randomDevice(draft, catalog))}
                        onRestoreScreen={
                          device.manualScreen
                            ? () => editor.set('display', device.originalDisplay)
                            : undefined
                        }
                      />
                    </>
                  ) : (
                    waiting
                  )}
                </EditorPage>
                <EditorPage hidden={active !== 'network'}>
                  <ProxySection
                    selection={selection}
                    proxies={proxies}
                    password={proxyPassword}
                    onPassword={setProxyPassword}
                    pool={proxyPool}
                    onPool={setProxyPool}
                  />
                  {catalog ? (
                    <RegionSection grouped={proxyPool?.kind === 'group'} pooled={!!proxyPool} />
                  ) : (
                    waiting
                  )}
                </EditorPage>
                {!firefox && (
                  <EditorPage hidden={active !== 'extensions'}>
                    <ExtensionSection
                      extensions={extensions}
                      proxyPassword={proxyPassword}
                      proxyPool={poolProblem ? undefined : proxyPool}
                      onChange={(next) => {
                        setExtensions(next)
                        clearMessages()
                      }}
                    />
                  </EditorPage>
                )}
                <EditorPage hidden={active !== 'advanced'}>
                  {catalog ? <AdvancedSection /> : waiting}
                  {showMute && (
                    <DetailLink
                      label={launchArgs.includes(muteArg) ? '启动时静音已开启' : '启动时静音已关闭'}
                      onClick={() => selectPage('common')}
                    />
                  )}
                </EditorPage>
                <EditorPage hidden={active !== 'data'}>
                  <EditorSection id="cookies" title="初始 Cookie">
                    <p className="text-muted-foreground text-xs">
                      {t(
                        '初始 Cookie 仅保存在导入的电脑上。应用新版本时，会替换涉及域名及子域名的 Cookie。'
                      )}
                    </p>
                    <CookieSection
                      unavailable={dataStatus?.localData?.initialCookiesAvailable === false}
                      saved={initial.cookies}
                      draft={cookieDraft}
                      parsed={cookieParse}
                      onChange={(next) => {
                        setCookieDraft(next)
                        clearMessages()
                      }}
                    />
                  </EditorSection>
                </EditorPage>
                {cloud && !firefox && (
                  <EditorPage hidden={active !== 'sync'}>
                    <SyncSection
                      onStartup={
                        sessionSync && startup.mode !== 'restore'
                          ? () => selectPage('common')
                          : undefined
                      }
                      sync={sync}
                      hint={sessionHint}
                      activity={syncing ? 'syncing' : phase === 'retry' ? 'retry' : null}
                      issueReason={dataStatus?.syncHistory?.[0]?.reason ?? undefined}
                      retry={{
                        onRetry:
                          initialSync.length && sync.length && (!phase || phase === 'retry')
                            ? retrySync?.open
                            : undefined,
                        disabled: disabled || Boolean(retrySync?.disabled),
                        dirty,
                        conflict: Boolean(retrySync?.conflict),
                      }}
                      onChange={(next) => {
                        setSync(next)
                        clearMessages()
                      }}
                    />
                  </EditorPage>
                )}
              </EditorProvider>
            </ScrollArea>
          </div>
          <SheetFooter className="flex-row-reverse flex-wrap items-center border-t py-3">
            <Button type="submit" disabled={!canSubmit}>
              {t(saving ? '保存中…' : '保存配置')}
            </Button>
            <Button variant="outline" type="button" disabled={locked} onClick={requestClose}>
              {t('取消')}
            </Button>
            <div
              className="text-muted-foreground flex min-w-28 flex-1 flex-wrap items-center gap-x-2 text-xs"
              role="status"
            >
              {emptySource ? (
                active !== 'network' && (
                  <DetailLink label="网络设置" onClick={() => selectPage('network')} />
                )
              ) : poolProblem ? (
                <DetailLink label={poolProblem} onClick={() => selectPage('network')} />
              ) : !catalog ? (
                <DetailLink label="选择内核" onClick={() => selectPage('common')} />
              ) : firstError ? (
                <DetailLink
                  label={t('有 {count} 项需要修改', { count: Object.keys(errors).length })}
                  onClick={() => showProblem(firstError)}
                />
              ) : device.undo ? (
                <>
                  {draft.seed !== initial.config.seed
                    ? t('设备和指纹种子已更新，网络设置保留')
                    : t('设备已更新，网络设置保留')}
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    disabled={disabled}
                    onClick={device.undo}
                  >
                    {t('撤销')}
                  </Button>
                </>
              ) : dirty ? (
                t('已修改 {groups}', {
                  groups: changedTitles.join(locale === 'zh-CN' ? '、' : ', '),
                })
              ) : (
                t('保存时检查配置')
              )}
              {phase === 'running' && (
                <span className="text-warning">{t('运行中，重新打开后生效')}</span>
              )}
            </div>
          </SheetFooter>
        </form>
      </EditorSheetContent>
      <AlertDialog
        open={Boolean(device.pending)}
        onOpenChange={(open) => {
          if (!open) device.cancel()
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('确认更换设备？')}</AlertDialogTitle>
            <AlertDialogDescription>
              {device.pending?.overwritten.length
                ? t('将替换手动修改的设置（{fields}），网络设置保留。', {
                    fields: device.pending.overwritten
                      .map((label) => t(label))
                      .join(locale === 'zh-CN' ? '、' : ', '),
                  })
                : t('将替换已保存的设备设置，网络设置保留。')}
              {device.pending?.seedChanged && !isNew && (
                <span className="text-warning mt-2 block">
                  {t(
                    '将重新生成指纹种子，保留本机的 Cookie 和网站数据。保存前请关闭此配置的浏览器。部分网站可能要求重新登录。'
                  )}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('保留当前设备')}</AlertDialogCancel>
            <AlertDialogAction onClick={device.confirm}>{t('确认切换')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmingClose} onOpenChange={setConfirmingClose}>
        <AlertDialogContent
          initialFocus={confirmationCancel}
          finalFocus={() => confirmationFocus.current ?? nameRef.current}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t('放弃未保存的修改？')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('当前修改尚未保存，放弃后无法恢复。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel ref={confirmationCancel}>{t('继续编辑')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmingClose(false)
                sheet.close()
              }}
            >
              {t('放弃修改')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  )
}
