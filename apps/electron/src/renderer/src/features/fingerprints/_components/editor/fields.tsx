import { createContext, useContext, useId, useEffect, useState, type ReactNode } from 'react'
import {
  type FingerprintCatalog,
  type FingerprintProxyExitRecord,
  type FingerprintRegionField,
  fieldId,
  getIn,
  type FingerprintDraft,
} from '@solipaw/contracts'
import { FieldError } from '@solipaw/ui/components/field'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@solipaw/ui/components/select'
import { Switch } from '@solipaw/ui/components/switch'
import { ToggleGroup, ToggleGroupItem } from '@solipaw/ui/components/toggle-group'
import { useLocale } from '@/i18n/locale-provider'
import { SheetSection, sheetRowGrid } from '@/components/sheet-section'
import type { BrowserSettingsState } from '../../../_hooks/use-browser-settings'
import type { IdentityWarning } from '../../_lib/fingerprint-warnings'

export type EditorValue = {
  draft: FingerprintDraft
  /** 选中的内核的能力；这个版本还没装好时为 null，通用设置仍可编辑（用 `useEditorShell`）。 */
  catalog: FingerprintCatalog | null
  /** 这个配置用的内核大版本（`m159`），`catalog` 是这个版本的能力。 */
  kernel: string
  kernelLoading: boolean
  /** 编辑已有配置时它保存的版本，换成更早的版本时提示。 */
  savedKernel: string | undefined
  /** 编辑已有配置时它的 id（检测出口时 core 向服务器取已保存的代理密码）；新建时为空。 */
  savedId: string | undefined
  /** 换内核版本：装好的读到它的能力再换上；没装的只是选中，等用户下载（装没装由内核版本那一栏判断）。 */
  chooseKernel: (milestone: string, installed: boolean) => void
  set: (path: string, value: unknown) => void
  replace: (draft: FingerprintDraft) => void
  changeDevice: (next: FingerprintDraft) => void
  errors: Record<string, string>
  /** 互相对不上的设置（见 `identityWarnings`），写在各自字段下面。 */
  warnings: readonly IdentityWarning[]
  disabled: boolean
  state: BrowserSettingsState
  ipMatch: readonly FingerprintRegionField[]
  setMatched: (field: FingerprintRegionField, matched: boolean) => void
  launchArgs: readonly string[]
  setLaunchArgs: (args: readonly string[]) => void
  /** 当前代理上次查到的出口（core 按代理记下）；没查过时为空。 */
  exit: FingerprintProxyExitRecord | null
}
const EditorContext = createContext<EditorValue | null>(null)
export const EditorProvider = EditorContext.Provider
/** 不看内核能力的字段（基础、内核版本和通用的字段组件）用这个：内核还没装好时也显示。 */
export function useEditorShell() {
  const value = useContext(EditorContext)
  if (!value) throw new Error('useEditor 需要 EditorProvider')
  return value
}
/** 看内核能力的分区用这个：它们只在读到能力（`catalog`）后显示。 */
export function useEditor(): EditorValue & { catalog: FingerprintCatalog } {
  const value = useEditorShell()
  const { catalog } = value
  if (!catalog) throw new Error('内核能力读到之前不显示这个分区')
  return { ...value, catalog }
}

/** 页内分区，标题右边可以放一个操作。样式与任务抽屉共用（`SheetSection`）。 */
export function EditorSection({
  id,
  title,
  action,
  children,
}: {
  id: string
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  const { t } = useLocale()
  return (
    <SheetSection id={`fp-section-${id}`} title={t(title)} action={action}>
      {children}
    </SheetSection>
  )
}

/** 一行设置：左边标签，右边控件，窄屏时上下排列。 */
export function Row({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string
  htmlFor?: string
  hint?: string | undefined
  children: ReactNode
}) {
  const { t } = useLocale()
  return (
    <div data-editor-row="" className={sheetRowGrid}>
      <Label htmlFor={htmlFor} className="self-start sm:min-h-8">
        {t(label)}
      </Label>
      <div className="min-w-0 space-y-2">
        {children}
        {hint && <p className="text-muted-foreground text-xs">{t(hint)}</p>}
      </div>
    </div>
  )
}

/** 字段的校验错误，写在控件下面；`paths` 是一起校验的几个字段，显示第一条。 */
export function FieldMessage({ paths }: { paths: readonly string[] }) {
  const { t } = useLocale()
  const { errors } = useEditorShell()
  const message = paths.map((path) => errors[path]).find(Boolean)
  return <FieldError className="text-xs">{message && t(message)}</FieldError>
}

/** 和别的设置对不上的提示，写在对应字段下面；内核照样接受，所以只提示，不拦保存。 */
function FieldWarnings({ path }: { path: string }) {
  const { t } = useLocale()
  const { warnings } = useEditorShell()
  return (
    <>
      {warnings
        .filter((warning) => warning.path === path)
        .map((warning) => (
          <p key={warning.message} className="text-warning text-xs">
            {t(warning.message, warning.values)}
          </p>
        ))}
    </>
  )
}

type FieldProps = { path: string; label: string; hint?: string }
export function Field({ path, label, hint, children }: FieldProps & { children: ReactNode }) {
  return (
    <Row label={label} htmlFor={fieldId(path)} hint={hint}>
      {children}
      <FieldWarnings path={path} />
      <FieldMessage paths={[path]} />
    </Row>
  )
}
function control(path: string, errors: Record<string, string>) {
  return {
    id: fieldId(path),
    'aria-invalid': Boolean(errors[path]),
  }
}

export function TextField({
  path,
  label,
  hint,
  placeholder,
  keepEmpty = false,
}: FieldProps & { placeholder?: string; keepEmpty?: boolean }) {
  const { draft, set, errors, disabled } = useEditorShell()
  return (
    <Field path={path} label={label} hint={hint}>
      <Input
        {...control(path, errors)}
        value={String(getIn(draft, path) ?? '')}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) =>
          set(path, keepEmpty || event.target.value.trim() ? event.target.value : undefined)
        }
      />
    </Field>
  )
}

/** 文本框保留输入中的内容（`0.`、`-`），数字才写回配置。 */
export function NumberField({
  path,
  label,
  hint,
  min,
  max,
  step = 1,
}: FieldProps & { min?: number; max?: number; step?: number }) {
  const { draft, set, errors, disabled } = useEditorShell()
  const value = getIn(draft, path) as number | undefined
  const [text, setText] = useState(value === undefined ? '' : String(value))
  useEffect(() => {
    setText((current) =>
      current !== '' && Number(current) === value
        ? current
        : value === undefined
          ? ''
          : String(value)
    )
  }, [value])
  return (
    <Field path={path} label={label} hint={hint}>
      <Input
        {...control(path, errors)}
        type="number"
        min={min}
        max={max}
        step={step}
        value={text}
        disabled={disabled}
        onChange={(event) => {
          setText(event.target.value)
          set(path, event.target.value === '' ? undefined : Number(event.target.value))
        }}
      />
    </Field>
  )
}

/** `description` 是选项后面的灰字（调用方已翻译）。 */
export type Option = {
  value: string | number | boolean
  label: string
  description?: string | undefined
}
export const nativeModes = [
  { value: 'native', label: '真实' },
  { value: 'custom', label: '自定义' },
] as const

/** 真实或自定义：真实省略这个字段，自定义时从选项里挑一个值，切到自定义时先选 `initial`（默认第一项）。 */
export function OptionField({
  path,
  label,
  hint,
  options,
  initial,
}: FieldProps & { options: readonly Option[]; initial?: Option['value'] | undefined }) {
  const { t } = useLocale()
  const { draft, set, errors, disabled } = useEditorShell()
  const current = getIn(draft, path) as Option['value'] | undefined
  const selected = options.find((option) => option.value === current)
  return (
    <ModeField
      path={path}
      label={label}
      hint={hint}
      value={current === undefined ? 'native' : 'custom'}
      options={nativeModes}
      onChange={(next) => set(path, next === 'native' ? undefined : (initial ?? options[0]?.value))}
      inline={
        current !== undefined && (
          <Select
            value={String(current)}
            disabled={disabled}
            onValueChange={(value) =>
              set(path, options.find((option) => String(option.value) === value)?.value)
            }
          >
            <SelectTrigger
              aria-label={t(label)}
              aria-invalid={Boolean(errors[path])}
              className="w-40"
            >
              <SelectValue>{t(selected?.label ?? String(current))}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={String(option.value)} value={String(option.value)}>
                  {t(option.label)}
                  {option.description && (
                    <span className="text-muted-foreground text-xs">{option.description}</span>
                  )}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      }
    />
  )
}

/**
 * 一种取值方式；`icon` 放在名字前面。`group` 是分组名：有分组时每组一行按钮、组名写在前面，
 * 仍是同一个单选（操作系统按桌面、手机分组）。
 */
export type ModeOption<Mode extends string> = {
  value: Mode
  label: string
  disabled?: boolean
  icon?: ReactNode
  group?: string
}
type ModeGroup<Mode extends string> = { label: string | undefined; options: ModeOption<Mode>[] }
/** 相邻、组名相同的选项归成一组。 */
function modeGroups<Mode extends string>(options: readonly ModeOption<Mode>[]) {
  return options.reduce<ModeGroup<Mode>[]>((groups, option) => {
    const last = groups.at(-1)
    if (last && last.label === option.group) last.options.push(option)
    else groups.push({ label: option.group, options: [option] })
    return groups
  }, [])
}

/**
 * 互斥的几种取值方式；选中的方式下面放它自己的控件，单个控件可以用 `inline` 放在同一行。
 * `value` 没有对应选项时都不选中。
 * 样式写在这里而不是 Toggle 上：选中态的 `bg-muted` 和编辑器的 `bg-popover` 暗色下是同一个颜色。
 * `path` 是这个字段在配置里的路径：对不上的提示写在下面；保存出错时标红并显示错误，焦点落到当前方式的按钮。
 */
export function ModeField<Mode extends string>({
  path,
  label,
  hint,
  value,
  options,
  onChange,
  inline,
  children,
}: {
  path?: string
  label: string
  hint?: string | undefined
  value: Mode | undefined
  options: readonly ModeOption<Mode>[]
  onChange: (value: Mode) => void
  inline?: ReactNode
  children?: ReactNode
}) {
  const { t } = useLocale()
  const { disabled, errors } = useEditorShell()
  const focusTarget =
    options.find((option) => option.value === value && !option.disabled) ??
    options.find((option) => !option.disabled)
  const groups = modeGroups(options)
  const toggles = (items: readonly ModeOption<Mode>[], name: string) => (
    <ToggleGroup
      aria-label={t(name)}
      aria-invalid={Boolean(path && errors[path])}
      size="sm"
      spacing={1}
      value={value !== undefined && items.some((option) => option.value === value) ? [value] : []}
      disabled={disabled}
      className="bg-muted-hover aria-invalid:ring-destructive/40 max-w-full flex-wrap p-0.5 aria-invalid:ring-2"
      onValueChange={(next) => {
        // 再点一次当前方式时没有选中项，保持不变。
        if (next[0]) onChange(next[0] as Mode)
      }}
    >
      {items.map((option) => (
        <ToggleGroupItem
          key={option.value}
          id={path && option === focusTarget ? fieldId(path) : undefined}
          value={option.value}
          disabled={option.disabled}
          className={`text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm ${items.length > 4 ? 'px-2' : 'px-3'}`}
        >
          {option.icon}
          {t(option.label)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
  return (
    <Row label={label} hint={hint}>
      <div className="flex flex-wrap items-center gap-2">
        {groups.some((group) => group.label) ? (
          <div role="group" aria-label={t(label)} className="grid gap-1.5">
            {groups.map((group) => (
              <div key={group.label ?? ''} className="flex items-center gap-2">
                <span aria-hidden="true" className="text-muted-foreground w-8 shrink-0 text-xs">
                  {group.label && t(group.label)}
                </span>
                {toggles(group.options, group.label ?? label)}
              </div>
            ))}
          </div>
        ) : (
          toggles(options, label)
        )}
        {inline}
      </div>
      {children}
      {path && <FieldWarnings path={path} />}
      {path && <FieldMessage paths={[path]} />}
    </Row>
  )
}

export function SwitchRow({
  label,
  checked,
  disabled,
  onChange,
  hint,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange(value: boolean): void
  hint?: string | undefined
}) {
  const { t } = useLocale()
  const id = useId()
  return (
    <div className="flex min-h-8 w-full items-center justify-between gap-4">
      <div className="grid min-w-0 gap-1">
        <Label htmlFor={id} className="text-sm font-medium">
          {t(label)}
        </Label>
        {hint && (
          <p id={id + '-hint'} className="text-muted-foreground text-xs leading-relaxed">
            {t(hint)}
          </p>
        )}
      </div>
      <Switch
        id={id}
        aria-label={t(label)}
        aria-describedby={hint ? id + '-hint' : undefined}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  )
}
