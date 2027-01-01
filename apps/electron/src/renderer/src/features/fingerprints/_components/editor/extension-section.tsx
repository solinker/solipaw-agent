import { useState } from 'react'
import { PlusIcon, PuzzleIcon, XIcon } from 'lucide-react'
import {
  fingerprintProxyServerSchema,
  MAX_FINGERPRINT_EXTENSIONS,
  mergeFingerprintExtensions,
  type FingerprintExtension,
  type ProxyPoolRef,
} from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'
import {
  ExtensionAddDialog,
  type ConfigDownloadProxy,
} from '../../../_components/extension-add-dialog'
import { errorToast } from '@/hooks/use-error-toast'
import type { ProxyDraft } from '../proxy-fieldset'
import { EditorSection, FieldMessage, useEditorShell } from './fields'

/**
 * 配置装的扩展（docs/fingerprint-extensions.md）：区块只有一个“添加”，来源都在二级面板里（`ExtensionAddDialog`：扩展库、
 * 本地文件、Chrome 应用商店）；没有扩展时不显示列表。配置只记引用，别的电脑打开时缺的先下载。同一个扩展（Chrome 扩展 ID 相同）
 * 再添加时换成新的那一份，位置不变。从商店下载默认走这个配置的代理（手动填写的还没填完整时不算），面板里可以换成
 * 直连或代理配置里的别的代理。
 */
export function ExtensionSection({
  extensions,
  proxyPassword,
  proxyPool,
  onChange,
}: {
  extensions: readonly FingerprintExtension[]
  /** 代理密码输入框里刚填、还没保存的。 */
  proxyPassword: string
  /** 编辑器里选的代理配置（和手动填写的代理二选一）。 */
  proxyPool: ProxyPoolRef | undefined
  onChange: (next: readonly FingerprintExtension[]) => void
}) {
  const { t } = useLocale()
  const { draft, disabled, savedId } = useEditorShell()
  const [adding, setAdding] = useState(false)

  const [undo, setUndo] = useState<readonly FingerprintExtension[]>()
  const merge = (added: readonly FingerprintExtension[]) => {
    // 满了也能添加：同一个扩展的新版本是替换，放不下的提示。
    const { extensions: next, dropped } = mergeFingerprintExtensions(extensions, added)
    setUndo(undefined)
    onChange(next)
    if (dropped)
      toast.add({
        ...errorToast,
        title: t('最多添加 {count} 个扩展', { count: MAX_FINGERPRINT_EXTENSIONS }),
      })
  }

  return (
    <EditorSection
      id="extensions"
      title="扩展"
      action={
        <div className="flex items-center gap-3">
          <span className="text-muted-foreground text-xs tabular-nums">
            {extensions.length} / {MAX_FINGERPRINT_EXTENSIONS}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            aria-haspopup="dialog"
            aria-expanded={adding}
            onClick={() => setAdding(true)}
          >
            <PlusIcon /> {t('添加扩展')}
          </Button>
        </div>
      }
    >
      {extensions.length ? (
        <ul className="divide-y rounded-lg border" aria-label={t('扩展')}>
          {extensions.map((extension) => (
            <li key={extension.id} className="flex items-center gap-3 px-3 py-2">
              <PuzzleIcon className="text-muted-foreground size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm" title={extension.name}>
                {extension.name}
              </span>
              <span className="text-muted-foreground shrink-0 font-mono text-xs">
                {extension.version}
              </span>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={t('移除 {name}', { name: extension.name })}
                disabled={disabled}
                onClick={() => {
                  setUndo(extensions)
                  onChange(extensions.filter((item) => item.id !== extension.id))
                }}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-xs">{t('此配置尚未添加扩展')}</p>
      )}
      {undo && (
        <Button
          type="button"
          variant="link"
          size="sm"
          disabled={disabled}
          onClick={() => {
            onChange(undo)
            setUndo(undefined)
          }}
        >
          {t('撤销移除')}
        </Button>
      )}
      <FieldMessage paths={['extensions']} />
      {adding ? (
        <ExtensionAddDialog
          current={extensions}
          library
          configProxy={configProxy(
            proxyPool,
            draft.proxy as ProxyDraft | undefined,
            proxyPassword,
            savedId,
            t
          )}
          onAdded={merge}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </EditorSection>
  )
}

/** 编辑器里的代理换成下载用的（代理配置里的按引用，手动填写的带上没保存的密码）；没有或地址不完整时没有这一项。 */
function configProxy(
  pool: ProxyPoolRef | undefined,
  proxy: ProxyDraft | undefined,
  password: string,
  fingerprintId: string | undefined,
  t: (text: string, values?: Record<string, string | number>) => string
): ConfigDownloadProxy | undefined {
  if (pool)
    return {
      proxy: { kind: 'pool', ref: pool },
      label:
        pool.kind === 'group'
          ? t('代理配置分组：{group}', { group: pool.group })
          : t('代理配置里选的代理'),
    }
  if (!proxy?.server || !fingerprintProxyServerSchema.safeParse(proxy.server).success)
    return undefined
  return {
    proxy: {
      kind: 'manual',
      server: proxy.server,
      ...(proxy.username && { username: proxy.username, ...(password && { password }) }),
      ...(proxy.username &&
        proxy.credentialId && {
          credentialId: proxy.credentialId,
          ...(fingerprintId && { fingerprintId }),
        }),
    },
    label: proxy.server,
  }
}
