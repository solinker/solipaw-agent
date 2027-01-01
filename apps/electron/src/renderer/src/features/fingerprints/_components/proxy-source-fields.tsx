import { useEffect, useRef, useState } from 'react'
import { ActivityIcon, PlusIcon } from 'lucide-react'
import type { ProxyPoolEntry, ProxyPoolRef } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { FieldError } from '@solipaw/ui/components/field'
import { FingerprintPresetPicker } from './fingerprint-preset-picker'
import { Spinner } from '@solipaw/ui/components/spinner'
import { ToggleGroup, ToggleGroupItem } from '@solipaw/ui/components/toggle-group'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from '@/providers/desktop-provider'
import { useProxySetup } from '../../_components/proxy-setup'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'
import type { ProxyPoolState } from '../../_hooks/use-proxy-pool'
import { proxyStatus, splitServer } from '../../proxies/_lib/proxy-pool-view'
import { emptyProxySource, proxySelectionProblem } from '../_lib/proxy-selection'
import { Row } from './editor/fields'
import { ProxyFieldset, type ProxyDraft, type ManualProxy } from './proxy-fieldset'

export function useProxyChoice(
  pool: ProxyPoolRef | undefined,
  proxy: ProxyDraft | undefined,
  password: string,
  commit: (pool: ProxyPoolRef | undefined, manual?: ManualProxy) => void,
  onEditManual?: () => void
) {
  const memory = useRef<{ proxy?: ProxyPoolRef; group?: ProxyPoolRef; manual?: ManualProxy }>({})
  const choose = (target: Source | ProxyPoolRef) => {
    if (proxy) memory.current.manual = { proxy, password }
    if (pool) memory.current[pool.kind] = pool
    if (target === 'manual') {
      if (onEditManual) onEditManual()
      else commit(undefined, memory.current.manual ?? { proxy: { server: '' }, password: '' })
    } else if (target === 'direct') commit(undefined)
    else if (typeof target === 'object') commit(target)
    else
      commit(
        memory.current[target] ??
          (target === 'proxy' ? { kind: 'proxy', id: '' } : { kind: 'group', group: '' })
      )
  }
  return {
    choose,
    initial: memory.current.manual,
    apply: (value: ManualProxy) => {
      commit(undefined, value)
      memory.current.manual = value
    },
  }
}

type Source = 'direct' | 'manual' | 'proxy' | 'group'
const sources: { value: Source; label: string }[] = [
  { value: 'direct', label: '直连' },
  { value: 'manual', label: '手动填写' },
  { value: 'proxy', label: '代理配置' },
  { value: 'group', label: '代理分组' },
]
const UNGROUPED = '\u0000'

/** 池里一个代理的一行说明：类型、地址和检测结果。 */
function EntryLine({ entry }: { entry: ProxyPoolEntry }) {
  const { t } = useLocale()
  const status = proxyStatus(entry, Date.now())
  const { scheme, address } = splitServer(entry.server)
  return (
    <p className="text-muted-foreground flex min-w-0 flex-wrap gap-x-2 text-xs">
      <span className="font-mono">{`${scheme} ${address}`}</span>
      {status === 'ok' && <span>{t('{ms} 毫秒', { ms: entry.check!.latencyMs ?? 0 })}</span>}
      {status === 'failed' && <span className="text-destructive">{t('不可用')}</span>}
      {status === 'unchecked' && <span>{t('未检测')}</span>}
      {entry.exit && (
        <span className="tabular-nums">
          {t('出口 {ip} · {country}', { ip: entry.exit.ip, country: entry.exit.country })}
        </span>
      )}
    </p>
  )
}

/**
 * 配置的代理来自哪里（docs/proxy-pool-design.md）：手动填写（`ProxyFieldset`）、直连、代理配置里的一个代理，
 * 或代理配置的一个分组（启动时在组里挑检测通过、延迟最低的，连不上换下一个）。编辑器的“代理”和列表的“修改代理”共用。
 * 选代理配置时 `config.proxy` 清空，选手动时 `pool` 清空：两者只能有一个。
 */
export function ProxySourceFields({
  pool,
  onPool,
  proxies,
  selection,
  ...manual
}: {
  selection?: ReturnType<typeof useProxyChoice>
  proxies: ProxyPoolState
  pool: ProxyPoolRef | undefined
  onPool: (pool: ProxyPoolRef | undefined) => void
  value: ProxyDraft | undefined
  password: string
  onChange: (proxy: ProxyDraft | undefined) => void
  onPassword: (password: string) => void
  state: BrowserSettingsState
  fingerprintId?: string | undefined
  disabled: boolean
  errors?: Readonly<Record<string, string>>
}) {
  const { t } = useLocale()
  const { client } = useCore()
  const openSetup = useProxySetup()
  const control = useRef<HTMLButtonElement>(null)
  const beforeSetup = useRef<ProxyPoolEntry[] | null>(null)
  const [checking, setChecking] = useState(false)
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null)
  const checkError = pool?.kind === 'proxy' && failure?.id === pool.id ? failure.message : ''
  const source: Source = pool?.kind ?? (manual.value ? 'manual' : 'direct')
  const batch = useProxyChoice(pool, manual.value, manual.password, (ref, value) => {
    onPool(ref)
    manual.onChange(value?.proxy)
    manual.onPassword(value?.password ?? '')
  })
  const disabled = manual.disabled
  const selected =
    pool?.kind === 'proxy' ? proxies.entries.find((entry) => entry.id === pool.id) : undefined
  const members =
    pool?.kind === 'group' ? proxies.entries.filter((entry) => entry.group === pool.group) : []
  const byGroup = new Map<string, ProxyPoolEntry[]>()
  for (const entry of proxies.entries)
    byGroup.set(entry.group ?? UNGROUPED, [...(byGroup.get(entry.group ?? UNGROUPED) ?? []), entry])
  const emptySource = emptyProxySource(pool, proxies)
  const poolError = proxySelectionProblem(pool, proxies) ?? manual.errors?.proxyPool

  // 等返回后新的列表替换旧快照，再聚焦对应的选择器或添加按钮。
  useEffect(() => {
    if (!beforeSetup.current || beforeSetup.current === proxies.entries || proxies.loading) return
    beforeSetup.current = null
    const target =
      document.getElementById(pool?.kind === 'proxy' ? 'fp-pool-proxy' : 'fp-pool-group') ??
      control.current
    target?.focus()
  }, [proxies.entries, proxies.loading, pool?.kind])
  const check = async (id: string) => {
    if (!client || checking) return
    setChecking(true)
    setFailure(null)
    try {
      await client.browsers.checkPoolProxies({ ids: [id] })
      await proxies.reload()
    } catch (cause) {
      setFailure({ id, message: cause instanceof Error ? cause.message : '检测失败' })
    } finally {
      setChecking(false)
    }
  }

  return (
    <>
      <Row label="代理来源">
        <ToggleGroup
          aria-label={t('代理来源')}
          size="sm"
          spacing={1}
          disabled={disabled}
          className="bg-muted-hover max-w-full flex-wrap p-0.5"
          value={[source]}
          onValueChange={(next) => {
            const value = next[0] as Source | undefined
            if (!value) return
            if (selection) selection.choose(value)
            else batch.choose(value)
          }}
        >
          {sources.map((item) => (
            <ToggleGroupItem
              className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground px-3 aria-pressed:shadow-sm"
              key={item.value}
              value={item.value}
            >
              {t(item.label)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      {source === 'manual' && selection && (
        <Row label="当前代理">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted-foreground min-w-0 text-xs break-all">
              {manual.value?.server}
            </span>
            <Button
              type="button"
              aria-haspopup="dialog"
              size="sm"
              variant="outline"
              disabled={disabled}
              data-issue-paths="proxy proxy.server proxy.username proxy.password"
              onClick={() => selection.choose('manual')}
            >
              {t('编辑代理')}
            </Button>
          </div>
        </Row>
      )}
      {(source === 'direct' || source === 'manual') && (
        <ProxyFieldset key={source} {...manual} summary={!!selection || source === 'direct'} />
      )}
      {pool && proxies.error && (
        <div className="flex items-center gap-2 text-sm">
          <FieldError>{t(proxies.error)}</FieldError>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={proxies.loading || disabled}
            onClick={() => void proxies.reload()}
          >
            {t('重试')}
          </Button>
        </div>
      )}
      {pool && !proxies.loaded && !proxies.error && <Spinner />}
      {emptySource && (
        <Row label={emptySource === 'proxy' ? '代理' : '分组'}>
          <Button
            ref={control}
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || proxies.loading}
            onClick={() => {
              beforeSetup.current = proxies.entries
              openSetup(emptySource, onPool)
            }}
          >
            <PlusIcon />
            {t(emptySource === 'proxy' ? '添加代理' : '添加分组')}
          </Button>
        </Row>
      )}
      {source === 'proxy' && proxies.entries.length > 0 && (
        <Row label="代理" htmlFor="fp-pool-proxy">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
            <FingerprintPresetPicker
              id="fp-pool-proxy"
              label={t('代理')}
              value={pool?.kind === 'proxy' ? pool.id : ''}
              disabled={disabled}
              placeholder={pool?.kind === 'proxy' && pool.id ? '代理已不在代理配置里' : '选择代理'}
              options={proxies.entries.map((entry) => ({
                value: entry.id,
                label: entry.name,
                group: entry.group ?? '未分组',
                keywords: entry.server,
              }))}
              onChange={(id) => onPool({ kind: 'proxy', id })}
            />
            <Button
              type="button"
              variant="outline"
              aria-busy={checking}
              disabled={disabled || !selected}
              onClick={() => selected && void check(selected.id)}
            >
              {checking ? <Spinner /> : <ActivityIcon />}
              {t(checking ? '检测中…' : '检测')}
            </Button>
          </div>
          {selected && <EntryLine entry={selected} />}
          <FieldError className="text-xs">
            {(checkError || poolError) && t(checkError || poolError!)}
          </FieldError>
        </Row>
      )}
      {source === 'group' && proxies.groups.length > 0 && (
        <Row label="分组" htmlFor="fp-pool-group">
          <FingerprintPresetPicker
            id="fp-pool-group"
            label={t('分组')}
            value={pool?.kind === 'group' ? pool.group : ''}
            disabled={disabled}
            placeholder="选择分组"
            options={proxies.groups.map((group) => ({
              value: group,
              label: group,
              description: t('{count} 个代理', { count: (byGroup.get(group) ?? []).length }),
            }))}
            onChange={(group) => onPool({ kind: 'group', group })}
          />
          {pool?.kind === 'group' && pool.group && (
            <p className="text-muted-foreground text-xs">
              {t('{count} 个代理，{ok} 个最近检测可用', {
                count: members.length,
                ok: members.filter((entry) => proxyStatus(entry, Date.now()) === 'ok').length,
              })}
            </p>
          )}
          <FieldError className="text-xs">{poolError && t(poolError)}</FieldError>
        </Row>
      )}
    </>
  )
}
