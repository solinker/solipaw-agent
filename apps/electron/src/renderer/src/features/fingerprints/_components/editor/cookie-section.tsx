import { useAccount } from '@/providers/account-provider'
import { useMemo, useState } from 'react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogHeader,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from '@solipaw/ui/components/alert-dialog'
import {
  fingerprintCookieDomains,
  type FingerprintCookieError,
  type FingerprintCookieJar,
  fieldId,
} from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { Textarea } from '@solipaw/ui/components/textarea'
import { EditPanel, PanelSummary } from './settings-panel'
import { useLocale } from '@/i18n/locale-provider'
import {
  emptyCookieDraft,
  COOKIE_DOMAINS_SHOWN,
  cookieFormatLabels,
  cookieFormatOf,
  parseCookieText,
  previewCookieMerge,
  type CookieDraft,
  type CookieParse,
} from '../../_lib/fingerprint-cookies'
import { ModeField, Row, useEditorShell } from './fields'

type Translate = ReturnType<typeof useLocale>['t']
const PLACEHOLDER = '支持格式：JSON、Netscape、Name=Value'

function domainSummary(domains: readonly string[], total: number, t: Translate) {
  const shown = domains.slice(0, COOKIE_DOMAINS_SHOWN).join('、')
  return total > COOKIE_DOMAINS_SHOWN
    ? t('{domains} 等 {count} 个域名', { domains: shown, count: total })
    : shown
}

function errorText(error: FingerprintCookieError, t: Translate) {
  const { position } = error
  if (!position) return t(error.reason)
  const at =
    'line' in position
      ? t('第 {n} 行', { n: position.line })
      : t('第 {n} 条', { n: position.entry })
  return `${at}：${t(error.reason)}`
}

/** 解析结果一行：识别成什么格式、多少条、哪些域名，以及过期、重复、localStorage 这些没导入的。 */
function parsedSummary(parsed: Extract<CookieParse, { ok: true }>['value'], t: Translate) {
  const domains = fingerprintCookieDomains(parsed.cookies)
  return [
    t('识别为 {format}：{count} 条，{domains}', {
      format: cookieFormatLabels[parsed.format],
      count: parsed.cookies.length,
      domains: domainSummary(domains, domains.length, t),
    }),
    parsed.expired && t('{count} 条已过期，不导入', { count: parsed.expired }),
    parsed.duplicates && t('{count} 条重复，保留后面的', { count: parsed.duplicates }),
    parsed.storage && t('localStorage 不导入'),
  ]
    .filter(Boolean)
    .join('；')
}

/** 粘贴框加 Name=Value 的所属网站：首次和追加粘贴共用。 */
function CookieInput({
  id,
  label,
  placeholder,
  text,
  site,
  parsed,
  disabled,
  invalid,
  onText,
  onSite,
}: {
  id: string
  label: string
  placeholder: string
  text: string
  site: string
  parsed: CookieParse
  disabled: boolean
  invalid?: boolean
  onText: (text: string) => void
  onSite: (site: string) => void
}) {
  const { t } = useLocale()
  return (
    <>
      <Textarea
        id={id}
        aria-label={t(label)}
        aria-invalid={invalid || parsed?.ok === false}
        value={text}
        placeholder={t(placeholder)}
        spellCheck={false}
        autoComplete="off"
        disabled={disabled}
        className="max-h-60 min-h-24 font-mono text-xs"
        onChange={(event) => onText(event.target.value)}
      />
      {cookieFormatOf(text) === 'header' && (
        <div className="flex items-center gap-2">
          <Label
            htmlFor={`${id}-site`}
            className="text-muted-foreground shrink-0 text-xs font-normal"
          >
            {t('所属网站')}
          </Label>
          <Input
            id={`${id}-site`}
            value={site}
            placeholder="example.com"
            disabled={disabled}
            className="h-7 text-xs"
            onChange={(event) => onSite(event.target.value)}
          />
        </div>
      )}
      {parsed && (
        <p
          className={parsed.ok ? 'text-muted-foreground text-xs' : 'text-destructive text-xs'}
          role={parsed.ok ? undefined : 'alert'}
        >
          {parsed.ok ? parsedSummary(parsed.value, t) : errorText(parsed.error, t)}
        </p>
      )}
    </>
  )
}

type CookieEditorProps = {
  saved: FingerprintCookieJar | undefined
  unavailable: boolean
  draft: CookieDraft
  onChange(draft: CookieDraft): void
}

// 页面只拿得到已保存的摘要。这里的两份输入都来自当前编辑会话，最终合并由 core 处理。
function CookiePanel({
  saved,
  unavailable,
  draft,
  onChange,
  onClose,
}: CookieEditorProps & { onClose(): void }) {
  const { t } = useLocale()
  const { disabled } = useEditorShell()
  const [value, setValue] = useState(draft)
  const [extra, setExtra] = useState<CookieDraft>()
  const parsed = useMemo(() => parseCookieText(value.text, value.site), [value.text, value.site])
  const added = useMemo(() => (extra ? parseCookieText(extra.text, extra.site) : null), [extra])
  const preview = useMemo(
    () =>
      added?.ok && parsed?.ok
        ? previewCookieMerge(parsed.value.cookies, added.value.cookies)
        : null,
    [added, parsed]
  )
  const dirty =
    value.text !== draft.text ||
    value.site !== draft.site ||
    value.cleared !== draft.cleared ||
    !!(extra?.text || extra?.site)
  const blocked = !!saved && unavailable && !value.cleared
  const valid =
    !blocked &&
    (extra
      ? !!preview?.parsed?.ok
      : !!parsed?.ok || (!parsed && !!draft.text && value.cleared === draft.cleared))
  return (
    <EditPanel
      title="编辑初始 Cookie"
      dirty={dirty}
      locked={disabled}
      valid={valid}
      onClose={onClose}
      onConfirm={() => onChange(preview ? { ...value, text: preview.text, site: '' } : value)}
    >
      {saved && (
        <>
          <ModeField
            label="保存方式"
            value={value.cleared ? 'replace' : 'merge'}
            options={[
              { value: 'merge', label: '合并', disabled: unavailable },
              { value: 'replace', label: '替换' },
            ]}
            onChange={(mode) => setValue({ ...value, cleared: mode === 'replace' })}
          />
          <p className="text-muted-foreground text-xs">
            {blocked
              ? t('本机无法读取已保存的内容，请选择替换。')
              : value.cleared
                ? t('保存时替换已保存的 {count} 条。', { count: saved.count })
                : t('保存时合并进已保存的 {count} 条，名称、域名和路径都相同的用新的。', {
                    count: saved.count,
                  })}
          </p>
        </>
      )}
      <CookieInput
        id={fieldId('cookies')}
        label="Cookie"
        placeholder={PLACEHOLDER}
        text={value.text}
        site={value.site}
        parsed={parsed}
        disabled={disabled || blocked || !!extra}
        onText={(text) => setValue({ ...value, text })}
        onSite={(site) => setValue({ ...value, site })}
      />
      {extra ? (
        <>
          <CookieInput
            id="fp-cookies-merge"
            label="其他 Cookie"
            placeholder="其他 Cookie"
            text={extra.text}
            site={extra.site}
            parsed={added}
            disabled={disabled || blocked}
            onText={(text) => setExtra({ ...extra, text })}
            onSite={(site) => setExtra({ ...extra, site })}
          />
          {preview?.parsed?.ok === false && (
            <p role="alert" className="text-destructive text-xs">
              {errorText(preview.parsed.error, t)}
            </p>
          )}
          {preview?.parsed?.ok && (
            <p role="status" className="text-muted-foreground text-xs">
              {t('合并后共 {count} 条，覆盖 {replaced} 条', {
                count: preview.parsed.value.cookies.length,
                replaced: preview.replaced,
              })}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setExtra(undefined)}>
              {t('取消追加')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!valid}
              onClick={() => {
                if (preview?.parsed?.ok) {
                  setValue({ ...value, text: preview.text, site: '' })
                  setExtra(undefined)
                }
              }}
            >
              {t('合并 Cookie')}
            </Button>
          </div>
        </>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!parsed?.ok || blocked || disabled}
          onClick={() => setExtra(emptyCookieDraft)}
        >
          {t('追加一份')}
        </Button>
      )}
    </EditPanel>
  )
}

export function CookieSection(props: CookieEditorProps & { parsed: CookieParse }) {
  const local = useAccount().location === 'local'
  const { saved, draft, parsed, unavailable, onChange } = props
  const { t } = useLocale()
  const { disabled } = useEditorShell()
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [undo, setUndo] = useState<CookieDraft>()
  return (
    <Row label="Cookie">
      {saved && (
        <p className="text-xs break-all">
          {t('已保存 {count} 条：{domains}', {
            count: saved.count,
            domains: domainSummary(saved.domains, saved.domainCount, t),
          })}
        </p>
      )}
      {saved && unavailable && !draft.cleared && (
        <p className="text-warning text-xs">{t('本机无法读取已保存的内容，请选择替换。')}</p>
      )}
      <PanelSummary
        paths={['cookies']}
        summary={
          parsed?.ok
            ? parsedSummary(parsed.value, t)
            : draft.cleared
              ? t('保存时移除初始 Cookie')
              : saved
                ? t('保留已保存的内容')
                : t('未导入')
        }
        action={saved || parsed ? '编辑初始 Cookie' : '导入 Cookie'}
        onOpen={() => setOpen(true)}
      />
      {saved && parsed?.ok && (
        <p className="text-muted-foreground text-xs">
          {draft.cleared
            ? t('保存时替换已保存的 {count} 条。', { count: saved.count })
            : t('保存时合并进已保存的 {count} 条，名称、域名和路径都相同的用新的。', {
                count: saved.count,
              })}
        </p>
      )}
      {saved && (
        <div className="flex gap-2">
          {(!draft.cleared || parsed) && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={disabled}
              onClick={() => setRemoving(true)}
            >
              {t('移除初始 Cookie')}
            </Button>
          )}
          {draft.cleared && !parsed && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                onChange(undo ?? emptyCookieDraft)
                setUndo(undefined)
              }}
            >
              {t('撤销移除')}
            </Button>
          )}
        </div>
      )}
      {open && <CookiePanel {...props} onClose={() => setOpen(false)} />}
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('移除初始 Cookie？')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(local ? '移除初始 Cookie 不会清空浏览器。' : '移除初始 Cookie 不会清空浏览器或云端快照。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={disabled}
              onClick={() => {
                setRemoving(false)
                setUndo(draft)
                onChange({ ...emptyCookieDraft, cleared: true })
              }}
            >
              {t('移除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Row>
  )
}
