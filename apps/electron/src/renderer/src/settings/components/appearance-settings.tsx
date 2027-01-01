import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronDownIcon, DownloadIcon, MoonIcon, PlayIcon, RotateCcwIcon, SunIcon, UploadIcon, XIcon } from 'lucide-react'
import { useAppearance } from '@/components/appearance-provider'
import { SheetSection, sheetRowGrid } from '@/components/sheet-section'
import { Button } from '@solipaw/ui/components/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@solipaw/ui/components/collapsible'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@solipaw/ui/components/input-group'
import { RadioGroup, RadioGroupItem } from '@solipaw/ui/components/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@solipaw/ui/components/select'
import { Switch } from '@solipaw/ui/components/switch'
import { toast } from '@solipaw/ui/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@solipaw/ui/components/toggle-group'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'
import { useErrorToast, useFormErrorToast } from '@/hooks/use-error-toast'
import {
  appearanceAccents,
  appearanceFontStacks,
  appearancePresets,
  appearanceSchema,
  exportAppearance,
  getAppearanceTokens,
  importAppearance,
  maxAppearanceImportSize,
  resolveAppearanceMode,
  validateCustomColors,
  type AppearanceMode,
  type AppearancePatch,
  type AppearancePreferences,
} from '@solipaw/contracts/appearance-preferences'
import { ThemeThumb, WorkbenchPreview } from './appearance-preview'
import { SettingsPageHeader } from './settings-page-header'
import { useSettings } from './settings-provider'

/*
 * 设置 → 外观（只对这台设备生效）。
 * 左边是选项，分区和配置编辑器一样用 `SheetSection`；右边是一块缩小的工作台，宽屏时吸顶，窄屏时放在最上面。
 * 显示模式、主题、强调色、圆角、动画、字体字号点了立即生效；自定义颜色先在预览里看，通过对比度检查后点“应用”才生效；
 * 导入的主题也先在预览里看，确认后替换整套外观。
 */

const modes = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
] as const

const radii = [
  { value: 'compact', label: '紧凑', corner: 2 },
  { value: 'standard', label: '标准', corner: 5 },
  { value: 'soft', label: '柔和', corner: 9 },
] as const

const fontRows = [
  {
    key: 'ui',
    label: '界面',
    font: 'uiFont',
    fontLabel: '界面字体',
    size: 'uiFontSize',
    sizeLabel: '界面字号',
    min: 12,
    max: 18,
    options: [
      { value: 'inter', label: 'Inter' },
      { value: 'system', label: '系统字体' },
    ],
  },
  {
    key: 'content',
    label: '内容',
    font: 'contentFont',
    fontLabel: '内容字体',
    size: 'contentFontSize',
    sizeLabel: '内容字号',
    min: 12,
    max: 22,
    options: [
      { value: 'inherit', label: '跟随界面' },
      { value: 'system', label: '系统字体' },
      { value: 'serif', label: '衬线字体' },
    ],
  },
  {
    key: 'code',
    label: '代码',
    font: 'codeFont',
    fontLabel: '代码字体',
    size: 'codeFontSize',
    sizeLabel: '代码字号',
    min: 11,
    max: 20,
    options: [
      { value: 'system', label: '系统等宽字体' },
      { value: 'mono', label: '等宽字体' },
    ],
  },
] as const

const colorFields = [
  { key: 'background', label: '背景', token: '--background' },
  { key: 'foreground', label: '前景', token: '--foreground' },
  { key: 'accent', label: '强调色', token: '--brand' },
] as const
type ColorField = (typeof colorFields)[number]['key']
type CustomDraft = Record<AppearanceMode, Record<ColorField, string>>

/** 自定义颜色输入框的可访问名称（两种模式并排，名字里带上模式）。 */
const colorFieldNames: Record<AppearanceMode, Record<ColorField, string>> = {
  light: { background: '浅色背景', foreground: '浅色前景', accent: '浅色强调色' },
  dark: { background: '深色背景', foreground: '深色前景', accent: '深色强调色' },
}
const resetColorsLabel: Record<AppearanceMode, string> = {
  light: '恢复浅色默认颜色',
  dark: '恢复深色默认颜色',
}

const hex = /^#[0-9a-f]{6}$/i

function readCustomDraft(preferences: AppearancePreferences): CustomDraft {
  const values = (mode: AppearanceMode) => ({
    background: preferences.custom[mode]?.background ?? '',
    foreground: preferences.custom[mode]?.foreground ?? '',
    accent: preferences.custom[mode]?.accent ?? '',
  })
  return { light: values('light'), dark: values('dark') }
}

function draftCustomColors(draft: CustomDraft) {
  const colors = (mode: AppearanceMode) =>
    Object.fromEntries(
      colorFields
        .map(({ key }) => [key, draft[mode][key].trim()] as const)
        .filter(([, value]) => value !== '')
    )
  return { light: colors('light'), dark: colors('dark') }
}

const modeLabel = (mode: AppearanceMode) => (mode === 'dark' ? '深色' : '浅色')
const presetLabel = (preset: AppearancePreferences['preset']) =>
  appearancePresets.find((item) => item.id === preset)?.label ?? preset

/** 带缩略图的单选卡片（显示模式、主题）：选中时描主色边。 */
function OptionTile({ id, value, label, children }: { id: string; value: string; label: string; children: ReactNode }) {
  return (
    <label
      htmlFor={id}
      className="hover:bg-muted/60 has-data-checked:border-primary has-data-checked:ring-primary has-data-checked:bg-primary/5 flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl border p-1.5 pb-2 transition-colors has-data-checked:ring-1"
    >
      {children}
      <span className="flex min-w-0 items-center gap-2 px-1">
        <RadioGroupItem id={id} value={value} />
        <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{label}</span>
      </span>
    </label>
  )
}

/** 字号：整数输入框，超出范围时只标红、在下面说范围，不改已生效的字号。 */
function FontSizeInput({ id, label, value, min, max, resetVersion, onChange }: {
  id: string
  label: string
  value: number
  min: number
  max: number
  resetVersion: number
  onChange: (value: number) => void
}) {
  const { t } = useLocale()
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value, resetVersion])
  const number = Number(draft)
  const invalid = draft === '' || !Number.isInteger(number) || number < min || number > max
  return (
    <div className="space-y-1">
      <InputGroup className="w-24">
        <InputGroupInput
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={draft}
          aria-label={t(label)}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-range` : undefined}
          className="tabular-nums"
          onChange={(event) => {
            const next = event.target.value
            setDraft(next)
            const parsed = Number(next)
            if (next !== '' && Number.isInteger(parsed) && parsed >= min && parsed <= max) onChange(parsed)
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText>px</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
      {invalid ? (
        <p id={`${id}-range`} className="text-destructive text-xs">
          {t('请输入 {min} 至 {max} 之间的整数。', { min, max })}
        </p>
      ) : null}
    </div>
  )
}

/**
 * 一个自定义颜色：标签、色块（点开系统取色器，只是鼠标的快捷方式）和六位十六进制输入框；留空用主题的颜色。
 * 标签和输入框是外层网格的两格，同一列的标签对齐、宽度跟着最长的标签走。
 */
function ColorInput({ id, name, label, value, fallback, invalid, onChange }: {
  id: string
  name: string
  label: string
  value: string
  fallback: string
  invalid: boolean
  onChange: (value: string) => void
}) {
  const shown = hex.test(value.trim()) ? value.trim().toLowerCase() : fallback
  return (
    <>
      <label htmlFor={id} className="text-muted-foreground text-sm">
        {label}
      </label>
      <InputGroup className="min-w-0">
        <InputGroupAddon align="inline-start">
          <span className="ring-foreground/15 relative size-5 shrink-0 overflow-hidden rounded-full ring-1" style={{ background: shown }}>
            <input
              type="color"
              tabIndex={-1}
              aria-hidden="true"
              value={shown}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
              onChange={(event) => onChange(event.target.value)}
            />
          </span>
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          value={value}
          placeholder={fallback}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          aria-label={name}
          aria-invalid={invalid || undefined}
          aria-describedby="appearance-custom-errors"
          className="font-mono"
          onChange={(event) => onChange(event.target.value)}
        />
      </InputGroup>
    </>
  )
}

export function AppearanceSettings() {
  const { preferences, resolvedMode, update, reset, persisted, error } = useAppearance()
  const { setDirty, setNavigationBlocked } = useSettings()
  const { t } = useLocale()
  const reportImportError = useFormErrorToast()
  useErrorToast(error ?? '')
  const [customDraft, setCustomDraft] = useState<CustomDraft | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [customMode, setCustomMode] = useState<AppearanceMode>(resolvedMode)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [pendingImport, setPendingImport] = useState<AppearancePreferences | null>(null)
  const [importPreviewMode, setImportPreviewMode] = useState<AppearanceMode>(resolvedMode)
  const [resetVersion, setResetVersion] = useState(0)
  const [importing, setImporting] = useState(false)
  const importGeneration = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const draft = customDraft ?? readCustomDraft(preferences)
  const customDirty =
    customDraft !== null &&
    JSON.stringify(draftCustomColors(customDraft)) !==
      JSON.stringify(draftCustomColors(readCustomDraft(preferences)))
  const candidate = appearanceSchema.safeParse({
    ...preferences,
    custom: draftCustomColors(draft),
  })
  const colorValidation = candidate.success ? validateCustomColors(candidate.data) : null
  const customValid = candidate.success && colorValidation?.valid === true

  useEffect(() => {
    setDirty(customDirty || pendingImport !== null)
  }, [customDirty, pendingImport, setDirty])
  useEffect(() => {
    setNavigationBlocked(importing)
  }, [importing, setNavigationBlocked])
  useEffect(
    () => () => {
      importGeneration.current += 1
      setDirty(false)
      setNavigationBlocked(false)
    },
    [setDirty, setNavigationBlocked]
  )

  const discardImport = () => {
    importGeneration.current += 1
    setPendingImport(null)
    reportImportError('')
    setImporting(false)
    if (fileInput.current) fileInput.current.value = ''
  }
  const readImport = async (file: File) => {
    const generation = ++importGeneration.current
    setPendingImport(null)
    reportImportError('')
    setImporting(true)
    try {
      if (file.size > maxAppearanceImportSize)
        throw new Error('主题文件过大，请选择不超过 8 KB 的 JSON 文件。')
      const imported = importAppearance(await file.text())
      if (generation === importGeneration.current) {
        setPendingImport(imported)
        setImportPreviewMode(
          resolveAppearanceMode(imported.mode, window.matchMedia('(prefers-color-scheme: dark)').matches)
        )
      }
    } catch (cause) {
      if (generation === importGeneration.current)
        reportImportError(cause instanceof Error ? cause.message : '无法导入主题，请检查文件。')
    } finally {
      if (generation === importGeneration.current) setImporting(false)
    }
  }
  const downloadTheme = () => {
    reportImportError('')
    try {
      const url = URL.createObjectURL(new Blob([exportAppearance(preferences)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `solipaw-theme-${preferences.preset}.json`
      link.click()
      URL.revokeObjectURL(url)
      toast.add({ type: 'success', title: t('主题已导出。') })
    } catch {
      reportImportError('无法导出主题，请重试。')
    }
  }
  const resetAll = () => {
    if (!reset()) return
    setCustomDraft(null)
    setResetVersion((current) => current + 1)
    discardImport()
    toast.add({ type: 'success', title: t('已恢复默认外观。') })
  }
  const editColor = (mode: AppearanceMode, key: ColorField, value: string) => {
    setCustomMode(mode)
    setCustomDraft({ ...draft, [mode]: { ...draft[mode], [key]: value } })
  }
  const resetModeColors = (mode: AppearanceMode) => {
    if (!update({ custom: { ...preferences.custom, [mode]: {} } })) return
    setCustomDraft(customDraft === null ? null : { ...draft, [mode]: { background: '', foreground: '', accent: '' } })
  }

  // 预览看哪一套：待确认的导入 > 正在编辑的自定义颜色（通过检查的草稿，看最后编辑的那种模式）> 当前外观。
  const preview = pendingImport
    ? { preferences: pendingImport, mode: importPreviewMode }
    : advancedOpen
      ? { preferences: customValid && candidate.success ? candidate.data : preferences, mode: customMode }
      : { preferences, mode: resolvedMode }
  const accent = appearanceAccents.find((item) => item.id === preferences.accent) ?? appearanceAccents[0]
  // 下拉的 items 要保持同一个数组：每次渲染换新数组时，Select 在布局副作用里同步到内部 store，又触发重渲染，会一直循环。
  const fontItems = useMemo(
    () => fontRows.map((row) => row.options.map((option) => ({ value: option.value, label: t(option.label) }))),
    [t]
  )

  return (
    <section className="@container space-y-5" aria-labelledby="settings-heading">
      <SettingsPageHeader
        title={t('外观')}
        description={t('为当前设备选择主题、颜色和阅读习惯。')}
        actions={
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={importing} onClick={() => fileInput.current?.click()}>
              <UploadIcon />
              {t('导入')}
            </Button>
            <Button variant="outline" size="sm" onClick={downloadTheme}>
              <DownloadIcon />
              {t('导出')}
            </Button>
            <Button variant="outline" size="sm" onClick={resetAll}>
              <RotateCcwIcon />
              {t('恢复默认')}
            </Button>
          </div>
        }
      />
      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".json,application/json"
        aria-label={t('导入主题 JSON')}
        disabled={importing}
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void readImport(file)
        }}
      />
      {!persisted && error && (
        <p role="status" className="text-warning text-sm">
          {t('当前外观仅在本页面生效，刷新后不会保留。')}
        </p>
      )}
      {importing && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('正在读取主题…')}
        </p>
      )}
      {pendingImport && (
        <div className="bg-muted/50 flex flex-wrap items-center gap-3 rounded-xl p-3" data-testid="appearance-import">
          <ThemeThumb preferences={pendingImport} mode={importPreviewMode} className="h-12 w-20 shrink-0" />
          <p className="min-w-0 flex-1 text-sm">
            {t('导入的主题')} · {t(presetLabel(pendingImport.preset))}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => {
                if (!update(pendingImport)) return
                setCustomDraft(null)
                setResetVersion((current) => current + 1)
                discardImport()
                toast.add({ type: 'success', title: t('主题已导入。') })
              }}
            >
              {t('应用导入主题')}
            </Button>
            <Button size="sm" variant="ghost" onClick={discardImport}>
              {t('取消导入')}
            </Button>
          </div>
        </div>
      )}

      <div className="grid gap-6 @[52rem]:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)] @[52rem]:gap-8">
        <div className="min-w-0 space-y-2 self-start @[52rem]:sticky @[52rem]:top-0 @[52rem]:col-start-2 @[52rem]:row-start-1">
          <WorkbenchPreview preferences={preview.preferences} mode={preview.mode} loading={previewLoading} />
          <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-1 pl-1 text-xs">
            <p>
              {t(presetLabel(preview.preferences.preset))} · {t(modeLabel(preview.mode))}
              {pendingImport ? ` · ${t('导入预览')}` : advancedOpen && customValid && customDirty ? ` · ${t('未应用')}` : ''}
            </p>
            <Button size="xs" variant="ghost" onClick={() => setPreviewLoading((current) => !current)}>
              {previewLoading ? <XIcon aria-hidden /> : <PlayIcon aria-hidden />}
              {previewLoading ? t('返回工作台预览') : t('加载预览')}
            </Button>
          </div>
        </div>

        <div className="@container min-w-0 space-y-6 @[52rem]:col-start-1 @[52rem]:row-start-1">
          <SheetSection as="h2" title={t('显示模式')} className="pt-6">
            <RadioGroup
              aria-label={t('显示模式')}
              value={preferences.mode}
              onValueChange={(value) => {
                const mode = modes.find((item) => item.value === value)
                if (mode) update({ mode: mode.value })
              }}
              className="grid grid-cols-3 gap-2 @[34rem]:gap-3"
            >
              {modes.map(({ value, label }) => (
                <OptionTile key={value} id={`appearance-mode-${value}`} value={value} label={t(label)}>
                  {value === 'system' ? (
                    <span className="relative block">
                      <ThemeThumb preferences={preferences} mode="light" />
                      <ThemeThumb
                        preferences={preferences}
                        mode="dark"
                        className="absolute inset-0"
                        style={{ clipPath: 'polygon(58% 0, 100% 0, 100% 100%, 42% 100%)' }}
                      />
                    </span>
                  ) : (
                    <ThemeThumb preferences={preferences} mode={value} />
                  )}
                </OptionTile>
              ))}
            </RadioGroup>
          </SheetSection>

          <SheetSection
            as="h2"
            title={t('主题')}
            action={<span className="text-muted-foreground text-xs tabular-nums">{appearancePresets.length}</span>}
            className="pt-6"
          >
            <RadioGroup
              aria-label={t('主题')}
              value={preferences.preset}
              onValueChange={(value) => {
                const preset = appearancePresets.find((item) => item.id === value)
                if (preset) update({ preset: preset.id })
              }}
              className="space-y-4"
            >
              <div className="space-y-2">
                <p className="text-muted-foreground text-xs font-medium">{t('特色氛围')}</p>
                <div className="grid grid-cols-2 gap-2 @[22rem]:grid-cols-3 @[34rem]:grid-cols-4 @[34rem]:gap-3">
                  {appearancePresets
                    .filter((preset) => preset.kind === 'expressive')
                    .map((preset) => (
                      <OptionTile key={preset.id} id={`appearance-preset-${preset.id}`} value={preset.id} label={t(preset.label)}>
                        <ThemeThumb
                          preferences={{ ...preferences, preset: preset.id, custom: {} }}
                          mode={resolvedMode}
                          badge={t(preset.tag)}
                        />
                      </OptionTile>
                    ))}
                </div>
              </div>
              <div className="space-y-2">
                <p className="text-muted-foreground text-xs font-medium">{t('经典配色')}</p>
                <div className="grid grid-cols-2 gap-2 @[22rem]:grid-cols-3 @[34rem]:grid-cols-4 @[34rem]:gap-3">
                  {appearancePresets
                    .filter((preset) => preset.kind === 'classic')
                    .map((preset) => (
                      <OptionTile key={preset.id} id={`appearance-preset-${preset.id}`} value={preset.id} label={t(preset.label)}>
                        <ThemeThumb preferences={{ ...preferences, preset: preset.id, custom: {} }} mode={resolvedMode} />
                      </OptionTile>
                    ))}
                </div>
              </div>
            </RadioGroup>
          </SheetSection>

          <SheetSection
            as="h2"
            title={<span id="appearance-accent-label">{t('强调色')}</span>}
            action={<span className="text-muted-foreground text-xs">{t(accent.label)}</span>}
            className="pt-6"
          >
            <RadioGroup
              aria-labelledby="appearance-accent-label"
              value={preferences.accent}
              onValueChange={(value) => {
                const next = appearanceAccents.find((item) => item.id === value)
                if (next) update({ accent: next.id })
              }}
              className="flex flex-wrap items-center gap-2.5"
            >
              {appearanceAccents.map((item, index) => {
                const tokens = getAppearanceTokens({ ...preferences, accent: item.id, custom: {} }, resolvedMode)
                return (
                  <span key={item.id} className="flex items-center gap-2.5">
                    <RadioGroupItem
                      value={item.id}
                      aria-label={t(item.label)}
                      className="data-checked:ring-foreground/40 ring-offset-background size-7 border-black/10 after:inset-[-3px] data-checked:border-black/10 data-checked:ring-2 data-checked:ring-offset-2 dark:border-white/15 dark:data-checked:border-white/15"
                      style={{ background: tokens['--primary'], '--primary-foreground': tokens['--primary-foreground'] } as CSSProperties}
                    />
                    {index === 0 ? <span aria-hidden="true" className="bg-border h-5 w-px" /> : null}
                  </span>
                )
              })}
            </RadioGroup>
          </SheetSection>

          <SheetSection as="h2" title={t('圆角与动画')} className="space-y-4 pt-6">
            <div className={cn(sheetRowGrid, 'items-center')}>
              <span id="appearance-radius-label" className="text-sm">
                {t('圆角')}
              </span>
              <ToggleGroup
                aria-labelledby="appearance-radius-label"
                size="sm"
                spacing={1}
                value={[preferences.radius]}
                className="bg-muted-hover w-fit max-w-full flex-wrap p-0.5"
                onValueChange={(next) => {
                  const radius = radii.find((item) => item.value === next[0])
                  if (radius) update({ radius: radius.value })
                }}
              >
                {radii.map((radius) => (
                  <ToggleGroupItem
                    key={radius.value}
                    value={radius.value}
                    className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground gap-1.5 px-3 font-normal aria-pressed:shadow-sm"
                  >
                    <span
                      aria-hidden="true"
                      className="size-3 border-t-2 border-l-2 border-current"
                      style={{ borderTopLeftRadius: radius.corner }}
                    />
                    {t(radius.label)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <div className={cn(sheetRowGrid, 'items-center')}>
              <label htmlFor="appearance-motion" className="text-sm">
                {t('减少动画')}
              </label>
              <Switch
                id="appearance-motion"
                checked={preferences.motion === 'reduce'}
                onCheckedChange={(reduce) => update({ motion: reduce ? 'reduce' : 'system' })}
              />
            </div>
          </SheetSection>

          <SheetSection as="h2" title={t('字体与阅读')} className="space-y-4 pt-6">
            {fontRows.map((row, rowIndex) => {
              const fontId = `appearance-${row.key}-font`
              const stacks: Record<string, string> = appearanceFontStacks[row.font]
              return (
                <div key={row.key} className={cn(sheetRowGrid, 'items-start')}>
                  <label htmlFor={fontId} className="text-sm sm:pt-1.5">
                    {t(row.label)}
                  </label>
                  <div className="flex min-w-0 flex-wrap items-start gap-2">
                    <Select
                      value={preferences[row.font]}
                      items={fontItems[rowIndex]}
                      onValueChange={(next) => {
                        const option = row.options.find((item) => item.value === next)
                        if (option) update({ [row.font]: option.value } as AppearancePatch)
                      }}
                    >
                      <SelectTrigger id={fontId} aria-label={t(row.fontLabel)} className="w-48 max-w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {row.options.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {/* 每项显示成自己的字体；样式放在里层，SelectItem 的属性每次渲染都要保持不变。 */}
                            <span style={{ fontFamily: stacks[option.value] }}>{t(option.label)}</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FontSizeInput
                      id={`appearance-${row.key}-size`}
                      label={row.sizeLabel}
                      value={preferences[row.size]}
                      min={row.min}
                      max={row.max}
                      resetVersion={resetVersion}
                      onChange={(size) => update({ [row.size]: size } as AppearancePatch)}
                    />
                  </div>
                </div>
              )
            })}
          </SheetSection>

          <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen} className="border-t pt-6">
            <SheetSection
              as="h2"
              title={
                <CollapsibleTrigger className="group/trigger hover:text-foreground/80 focus-visible:ring-ring/50 flex items-center gap-1 rounded-sm outline-none focus-visible:ring-3">
                  {t('高级自定义')}
                  <ChevronDownIcon className="text-muted-foreground size-4 transition-transform group-data-[panel-open]/trigger:rotate-180" />
                </CollapsibleTrigger>
              }
            >
              <CollapsibleContent className="space-y-4">
                <div className="grid gap-3 @[34rem]:grid-cols-2">
                  {(['light', 'dark'] as const).map((mode) => {
                    const defaults = getAppearanceTokens({ ...preferences, custom: {} }, mode)
                    const changed =
                      Object.keys(preferences.custom[mode] ?? {}).length > 0 ||
                      Object.values(draft[mode]).some((value) => value.trim() !== '')
                    return (
                      <div
                        key={mode}
                        className={cn('bg-muted/50 space-y-2.5 rounded-xl p-3', customMode === mode && 'ring-primary/40 ring-1')}
                        onFocus={() => setCustomMode(mode)}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-sm font-medium">
                            {mode === 'light' ? <SunIcon className="size-4" /> : <MoonIcon className="size-4" />}
                            {t(modeLabel(mode))}
                          </span>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            disabled={!changed}
                            aria-label={t(resetColorsLabel[mode])}
                            title={t(resetColorsLabel[mode])}
                            onClick={() => resetModeColors(mode)}
                          >
                            <RotateCcwIcon />
                          </Button>
                        </div>
                        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
                        {colorFields.map(({ key, label, token }) => {
                          const value = draft[mode][key]
                          const invalidFormat = value.trim() !== '' && !hex.test(value.trim())
                          const invalidContrast = colorValidation?.errors.some(
                            (issue) => issue.mode === mode && issue.field === key
                          )
                          return (
                            <ColorInput
                              key={key}
                              id={`appearance-custom-${mode}-${key}`}
                              name={t(colorFieldNames[mode][key])}
                              label={t(label)}
                              value={value}
                              fallback={defaults[token]}
                              invalid={invalidFormat || Boolean(invalidContrast)}
                              onChange={(next) => editColor(mode, key, next)}
                            />
                          )
                        })}
                        </div>
                      </div>
                    )
                  })}
                </div>
                <div id="appearance-custom-errors" className="space-y-1 text-sm empty:hidden" aria-live="polite">
                  {!candidate.success && <p className="text-destructive">{t('请输入有效的 6 位十六进制颜色。')}</p>}
                  {colorValidation?.errors.map((issue, index) => (
                    <p key={`${issue.mode}-${issue.field}-${index}`} className="text-destructive">
                      {t(modeLabel(issue.mode))}：{t(issue.message)}
                      {issue.ratio !== undefined && ` (${t('对比度 {ratio}∶1', { ratio: issue.ratio.toFixed(2) })})`}
                    </p>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={!customDirty || !customValid}
                    onClick={() => {
                      if (candidate.success && customValid && update({ custom: candidate.data.custom })) {
                        setCustomDraft(null)
                        toast.add({ type: 'success', title: t('自定义颜色已应用。') })
                      }
                    }}
                  >
                    {t('应用自定义颜色')}
                  </Button>
                  <Button size="sm" variant="outline" disabled={customDraft === null} onClick={() => setCustomDraft(null)}>
                    {t('放弃颜色修改')}
                  </Button>
                </div>
              </CollapsibleContent>
            </SheetSection>
          </Collapsible>
        </div>
      </div>
    </section>
  )
}
