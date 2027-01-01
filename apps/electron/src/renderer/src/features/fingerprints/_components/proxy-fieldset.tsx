import { useRef, useState, type ClipboardEvent } from 'react'
import {
  fingerprintConfigSchema,
  fingerprintProxyExitKey,
  fingerprintProxyServerSchema,
  fieldId,
  parseProxyText,
  proxyFields,
  proxyServer,
  type ProxyFields,
} from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { FieldError } from '@solipaw/ui/components/field'
import { Input } from '@solipaw/ui/components/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@solipaw/ui/components/select'
import { Spinner } from '@solipaw/ui/components/spinner'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'
import { errorToast } from '@/hooks/use-error-toast'
import { EditPanel } from './editor/settings-panel'
import { Row } from './editor/fields'

/** 配置里的 `proxy`：地址没填完时 `server` 可以是空的，保存时校验。 */
export type ProxyDraft = { server: string; username?: string; credentialId?: string }

const schemes = [
  { value: 'http', label: 'HTTP' },
  { value: 'https', label: 'HTTPS（加密代理）' },
  { value: 'socks4', label: 'SOCKS4' },
  { value: 'socks5', label: 'SOCKS5' },
]
/** SOCKS4 没有账号密码：选它时不显示这两项，配置里也不带账号。 */
const accountless = (scheme: string) => scheme === 'none' || scheme === 'socks4'

/** 账号为空时去掉这个键，保存的形状和契约一致。 */
const withAccount = ({ username, ...proxy }: ProxyDraft): ProxyDraft => ({
  ...proxy,
  ...(username?.trim() && { username }),
})

/**
 * 代理的填写和检测出口，编辑器的“代理”分类和列表“更多”里的“修改代理”共用，交互只在这里写一份。
 * - 切到“不使用代理”再切回来，账号和已保存的密码（`credentialId`）还在；未提交的代理只在当前编辑会话暂存。
 * - 已保存的密码一直沿用，改账号也沿用（同一家代理换地区、换会话常常只改账号），填了新密码才替换。
 * - 切到 SOCKS4 时账号和已保存的密码先收起（配置里不带），切回别的类型时恢复。
 * - 往地址框粘贴整串代理（`主机:端口:账号:密码`、`socks5://账号:密码@主机:端口`）时拆到各个字段。
 * - 检测出口不改配置，也不锁表单；不使用代理时查这台电脑的出口。出口按地址加账号记在 core（`state.exits`），
 *   所以改了地址或账号，显示的就是另一条记录；失败原因只对当时的地址、账号和密码有效。
 */
export function ProxyFieldset({
  value,
  password,
  onChange,
  onPassword,
  state,
  fingerprintId,
  disabled,
  errors = {},
  summary,
}: {
  value: ProxyDraft | undefined
  /** 新填的密码，不进配置，保存时单独交给 core。 */
  password: string
  onChange: (proxy: ProxyDraft | undefined) => void
  onPassword: (password: string) => void
  state: BrowserSettingsState
  /** 已保存的配置的 id：检测出口时 core 用它向服务器取已保存的密码；新建时为空。 */
  fingerprintId?: string | undefined
  disabled: boolean
  /** 校验错误，键是 `proxy.server`、`proxy.username`、`proxy.password`。 */
  summary?: boolean
  errors?: Readonly<Record<string, string>>
}) {
  const { t } = useLocale()
  const [fields, setFields] = useState<ProxyFields>(() =>
    value && !value.server ? { scheme: 'http', host: '', port: '' } : proxyFields(value?.server)
  )
  const remembered = useRef(value)
  const [checking, setChecking] = useState(false)
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  const none = summary ? !value : fields.scheme === 'none'
  const target = none ? undefined : value
  const exitKey = fingerprintProxyExitKey(target)
  const exit = summary || none || fields.host.trim() ? state.exits[exitKey] : undefined
  const failureKey = `${exitKey}\n${password}`
  const username = value?.username ?? ''

  const update = (patch: Partial<ProxyFields>, account?: { username: string }) => {
    const next = { ...fields, ...patch }
    setFields(next)
    // 从没有账号的类型切回来时用记下的账号，此时 `value` 里没有账号。
    const base = accountless(fields.scheme) ? remembered.current : value
    if (accountless(next.scheme)) {
      if (!accountless(fields.scheme)) remembered.current = value ?? remembered.current
      onPassword('')
      onChange(next.scheme === 'none' ? undefined : { server: proxyServer(next) })
    } else onChange(withAccount({ ...base, ...account, server: proxyServer(next) }))
  }
  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = parseProxyText(event.clipboardData.getData('text'))
    if (!pasted) return
    event.preventDefault()
    const { scheme, host, port } = pasted
    update(
      { ...(scheme && { scheme }), host, port },
      pasted.username === undefined ? undefined : { username: pasted.username }
    )
    if (pasted.password !== undefined && !accountless(scheme ?? fields.scheme))
      onPassword(pasted.password)
  }
  const check = async () => {
    if (checking) return
    const key = failureKey
    // 填得不完整的在这里拦下，原因写在按钮下面，不弹提示。
    if (target && !fingerprintProxyServerSchema.safeParse(target.server).success)
      return setFailure({ key, message: '请输入有效的代理地址，并填写端口' })
    if (target?.username && !password && !target.credentialId)
      return setFailure({ key, message: '请填写代理密码' })
    setChecking(true)
    setFailure(null)
    try {
      await state.checkExit(target, { fingerprintId, password })
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '检测出口失败'
      setFailure({ key, message })
      toast.add({ ...errorToast, title: t('检测出口失败'), description: t(message) })
    } finally {
      setChecking(false)
    }
  }
  return (
    <>
      <Row
        label={summary ? '出口状态' : '代理类型'}
        htmlFor={summary ? undefined : 'fp-proxy-type'}
      >
        <div className="flex min-w-0 gap-2">
          {summary ? (
            <span className="text-muted-foreground flex-1 self-center text-xs" role="status">
              {checking
                ? t('检测中…')
                : failure?.key === failureKey
                  ? t('检测失败')
                  : exit
                    ? t('上次检测于 {time}，启动时重新确定', {
                        time: new Date(exit.checkedAt).toLocaleString(),
                      })
                    : t('出口未检测，启动时确定')}
            </span>
          ) : (
            <Select
              value={fields.scheme}
              disabled={disabled}
              onValueChange={(scheme) => update({ scheme: scheme ?? 'none' })}
            >
              <SelectTrigger id="fp-proxy-type" className="min-w-0 flex-1">
                <SelectValue>
                  {t(schemes.find((item) => item.value === fields.scheme)?.label ?? '')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {schemes.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {t(item.label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {/* 检测中不禁用按钮：禁用会让它失去焦点，重复点击在 `check` 里忽略。 */}
          <Button
            type="button"
            variant="outline"
            aria-busy={checking}
            disabled={disabled || (!summary && !none && !fields.host.trim())}
            onClick={() => void check()}
          >
            {checking && <Spinner />}
            {t(checking ? '检测中…' : '检测出口')}
          </Button>
        </div>
        {exit && (
          <p className="text-muted-foreground text-xs">
            {t('出口 {ip} · {country} · {timezone}', {
              ip: exit.ip,
              country: exit.country,
              timezone: exit.timezone,
            })}
          </p>
        )}
        <FieldError className="text-xs">
          {failure?.key === failureKey && t(failure.message)}
        </FieldError>
      </Row>
      {!summary && !none && (
        <>
          <Row label="代理地址" htmlFor={fieldId('proxy.server')}>
            <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-1.5">
              <Input
                id={fieldId('proxy.server')}
                value={fields.host}
                placeholder="proxy.example.com"
                autoComplete="off"
                disabled={disabled}
                aria-invalid={Boolean(errors['proxy.server'])}
                onPaste={paste}
                onChange={(event) => update({ host: event.target.value })}
              />
              <Input
                aria-label={t('端口')}
                aria-invalid={Boolean(errors['proxy.server'])}
                inputMode="numeric"
                autoComplete="off"
                value={fields.port}
                placeholder={t('端口')}
                disabled={disabled}
                onChange={(event) =>
                  update({ port: event.target.value.replace(/\D/g, '').slice(0, 5) })
                }
              />
            </div>
            <FieldError className="text-xs">
              {errors['proxy.server'] && t(errors['proxy.server'])}
            </FieldError>
          </Row>
          {fields.scheme !== 'socks4' && (
            <>
              <Row label="账号" htmlFor={fieldId('proxy.username')}>
                <Input
                  id={fieldId('proxy.username')}
                  value={username}
                  placeholder={t('没有账号时留空')}
                  autoComplete="off"
                  disabled={disabled}
                  aria-invalid={Boolean(errors['proxy.username'])}
                  onChange={(event) => update({}, { username: event.target.value })}
                />
                <FieldError className="text-xs">
                  {errors['proxy.username'] && t(errors['proxy.username'])}
                </FieldError>
              </Row>
              <Row label="密码" htmlFor={fieldId('proxy.password')}>
                <Input
                  id={fieldId('proxy.password')}
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  placeholder={value?.credentialId ? t('留空沿用已保存的') : undefined}
                  disabled={disabled || !username.trim()}
                  aria-invalid={Boolean(errors['proxy.password'])}
                  onChange={(event) => onPassword(event.target.value)}
                />
                <FieldError className="text-xs">
                  {errors['proxy.password'] && t(errors['proxy.password'])}
                </FieldError>
              </Row>
            </>
          )}
        </>
      )}
    </>
  )
}

export type ManualProxy = { proxy: ProxyDraft; password: string }

export function ManualProxyPanel({
  initial,
  state,
  fingerprintId,
  disabled,
  onApply,
  onClose,
}: {
  initial?: ManualProxy
  state: BrowserSettingsState
  fingerprintId?: string
  disabled: boolean
  onApply(value: ManualProxy): void
  onClose(): void
}) {
  const [start] = useState<ProxyDraft>(initial?.proxy ?? { server: '' })
  const [proxy, setProxy] = useState(start)
  const [password, setPassword] = useState(initial?.password ?? '')
  const dirty = initial
    ? proxy.server !== initial.proxy.server ||
      proxy.username !== initial.proxy.username ||
      proxy.credentialId !== initial.proxy.credentialId ||
      password !== initial.password
    : proxy !== start || !!password
  const errors: Record<string, string> = {}
  const parsed = fingerprintConfigSchema.shape.proxy.safeParse(proxy)
  if (!parsed.success)
    for (const issue of parsed.error.issues)
      errors['proxy.' + String(issue.path[0])] = issue.message
  if (proxy.username && !proxy.credentialId && !password)
    errors['proxy.password'] = '请填写代理密码'
  return (
    <EditPanel
      title="编辑代理"
      locked={disabled}
      dirty={dirty}
      onClose={onClose}
      onConfirm={() => onApply({ proxy, password: proxy.username ? password : '' })}
      valid={!Object.keys(errors).length}
    >
      <ProxyFieldset
        state={state}
        fingerprintId={fingerprintId}
        disabled={disabled}
        value={proxy}
        onChange={(next) => {
          if (next) setProxy(next)
        }}
        password={password}
        onPassword={setPassword}
        errors={dirty ? errors : {}}
      />
    </EditPanel>
  )
}
