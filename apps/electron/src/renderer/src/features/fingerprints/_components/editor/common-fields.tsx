import { ChevronRightIcon } from 'lucide-react'
import {
  type FingerprintOs,
  type ProxyPoolRef,
  osName,
  deviceOses,
  draftOs,
  draftPhone,
  osSupport,
  osMissingReasons,
  withOsDevice,
  getIn,
  selectedGpu,
} from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@solipaw/ui/components/select'
import { useLocale } from '@/i18n/locale-provider'
import type { ProxyPoolState } from '../../../_hooks/use-proxy-pool'
import { phoneTitle } from './browser-section'
import { Row, useEditor, useEditorShell } from './fields'
import { FingerprintPresetPicker } from '../fingerprint-preset-picker'
import { OsIcon } from './os-icon'

export function DetailLink({ label, onClick }: { label: string; onClick: () => void }) {
  const { t } = useLocale()
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="h-auto shrink-0 gap-0.5 px-0 text-xs"
      onClick={onClick}
    >
      {t(label)} <ChevronRightIcon className="size-3.5" />
    </Button>
  )
}

export function QuickDevice({
  onOpen,
  manualScreen,
}: {
  onOpen: () => void
  manualScreen: boolean
}) {
  const { t } = useLocale()
  const { catalog, draft, changeDevice, disabled } = useEditor()
  const os = draftOs(draft, catalog.kernel.platform)
  const phone = draftPhone(draft, catalog)
  const width = getIn(draft, 'display.width')
  const height = getIn(draft, 'display.height')
  const scale = getIn(draft, 'display.device_scale_factor')
  const cores = getIn(draft, 'hardware.hardware_concurrency') as number | undefined
  const memory = getIn(draft, 'hardware.device_memory_gib') as number | undefined
  const summary = [
    phone ? phoneTitle(phone) : selectedGpu(catalog, draft)?.name,
    cores && t('{count} 核', { count: cores }),
    memory && `${memory} GB`,
    width && height ? `${width} × ${height}` : undefined,
    scale && `${scale}×`,
    manualScreen && t('手动设置'),
  ]
    .filter(Boolean)
    .join(' · ')
  const description = (value: FingerprintOs) => {
    const support = osSupport(catalog, value)
    if (support.status === 'unavailable') return t(osMissingReasons[support.missing])
    return t(
      support.status === 'native'
        ? '本机系统'
        : support.status === 'mobile'
          ? '手机模拟'
          : '桌面模拟'
    )
  }
  return (
    <Row label="设备" htmlFor="fp-quick-os">
      <div className="flex items-center gap-3">
        <Select
          value={os}
          disabled={disabled}
          onValueChange={(next) => {
            if (next && next !== os)
              changeDevice(withOsDevice(draft, catalog, next as FingerprintOs))
          }}
        >
          <SelectTrigger id="fp-quick-os" className="min-w-0 flex-1">
            <SelectValue>
              <OsIcon os={os} /> {osName[os]} · {description(os)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {deviceOses(catalog).map((value) => (
              <SelectItem
                key={value}
                value={value}
                disabled={osSupport(catalog, value).status === 'unavailable'}
              >
                <OsIcon os={value} /> {osName[value]}{' '}
                <span className="text-muted-foreground text-xs">{description(value)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DetailLink label="设备详情" onClick={onOpen} />
      </div>
      {summary && <p className="text-muted-foreground text-xs">{summary}</p>}
      {os === 'ios' && (
        <p className="text-warning text-xs">
          {t('iPhone 模拟使用 Chromium 引擎，无法提供 Safari 环境。')}
        </p>
      )}
    </Row>
  )
}

export function QuickNetwork({
  pool,
  proxies,
  onChoose,
  onOpen,
}: {
  pool: ProxyPoolRef | undefined
  proxies: ProxyPoolState
  onChoose: (value: ProxyPoolRef | 'manual' | 'direct') => void
  onOpen: () => void
}) {
  const { t } = useLocale()
  const { draft, disabled, ipMatch } = useEditorShell()
  const items: { ref: ProxyPoolRef; title: string }[] = [
    ...proxies.entries.map(({ id, name }) => ({
      ref: { kind: 'proxy' as const, id },
      title: name,
    })),
    ...proxies.groups.map((group) => ({ ref: { kind: 'group' as const, group }, title: group })),
  ]
  const keyOf = (ref: ProxyPoolRef) =>
    ref.kind === 'proxy' ? 'proxy:' + ref.id : 'group:' + ref.group
  const value = pool ? keyOf(pool) : draft.proxy ? 'manual' : 'direct'
  const region =
    ipMatch.length === 3
      ? '时区、语言和位置跟随出口'
      : ipMatch.length
        ? '部分地区设置跟随出口'
        : '地区设置不跟随出口'
  return (
    <Row label="连接方式" htmlFor="fp-quick-network">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <FingerprintPresetPicker
          id="fp-quick-network"
          label={t('连接方式')}
          value={value}
          disabled={disabled}
          placeholder={pool?.kind === 'group' ? '选择分组' : '选择代理'}
          options={[
            { value: 'direct', label: '直连' },
            { value: 'manual', label: '手动填写' },
            ...items.map(({ ref, title }) => ({
              value: keyOf(ref),
              label: title,
              group: ref.kind === 'group' ? '代理分组' : '代理配置',
            })),
          ]}
          onChange={(next) => {
            if (next === 'manual' || next === 'direct') return onChoose(next)
            const item = items.find(({ ref }) => keyOf(ref) === next)
            if (item) onChoose(item.ref)
          }}
        />
        <DetailLink label="网络设置" onClick={onOpen} />
      </div>
      <p className="text-muted-foreground text-xs">
        {pool?.kind === 'group' && t('启动时选择代理并确定出口') + ' · '}
        {t(region)}
      </p>
    </Row>
  )
}
