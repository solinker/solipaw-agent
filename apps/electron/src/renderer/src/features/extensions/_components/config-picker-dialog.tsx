import { ErrorToast } from '@/hooks/use-error-toast'
import { useEffect, useMemo, useState } from 'react'
import { SearchIcon } from 'lucide-react'
import type { FingerprintOption } from '@solipaw/contracts'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@solipaw/ui/components/input-group'
import { Label } from '@solipaw/ui/components/label'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Switch } from '@solipaw/ui/components/switch'
import {
  HeadCheckbox, ListBody, ListCell, ListEmpty, ListHead, ListHeaderRow, ListRow, ListTable, ListTableHeader,
} from '@/components/list-table'
import { PrimaryPanel, SecondaryPanel } from '@/components/secondary-panel'
import { useLocale } from '@/i18n/locale-provider'
import { useWorkspace } from '@/providers/desktop-provider'

/** 一个配置装着这个扩展的哪个版本（“设置配置”里预先勾上）。 */
export type ConfigMember = { version: string; outdated: boolean }
/** 选完以后要改的：装上最新版本的配置、卸下的配置。 */
export type ConfigPick = { add: string[]; remove: string[] }

/**
 * 选配置（docs/fingerprint-extensions.md#扩展管理页）：账号的全部配置（`fingerprints.options`），可搜索、多选。
 *
 * - `set`（一个扩展的“设置配置”）：装着它的预先勾上，勾上的就是要装的、取消勾的就是要卸下的，一次保存；
 *   “只看已装上”只列装着的。行上标出装着的版本（旧版本琥珀色）和这次会怎么改。
 * - `add`（勾了几个扩展时的“装到配置”）：只往配置里装，装着的锁定。
 *
 * 正在运行的配置标“运行中”：改了要重新打开浏览器才生效，底部提示有几个。
 */
export function ConfigPickerDialog({ title, mode, members, running, busy, onPick, onClose }: {
  title: string
  mode: 'set' | 'add'
  members: ReadonlyMap<string, ConfigMember>
  running: ReadonlySet<string>
  busy: boolean
  onPick(pick: ConfigPick): Promise<boolean>
  onClose(): void
}) {
  const workspace = useWorkspace()
  const { t } = useLocale()
  const [options, setOptions] = useState<FingerprintOption[] | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [onlyMembers, setOnlyMembers] = useState(false)
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set(mode === 'set' ? members.keys() : []))
  useEffect(() => {
    const controller = new AbortController()
    workspace.fingerprints.options(undefined, { signal: controller.signal }).then(setOptions, (cause: unknown) => {
      if (controller.signal.aborted) return
      setError(cause instanceof Error ? cause.message : '服务器暂时不可用')
      setOptions([])
    })
    return () => controller.abort()
  }, [])
  const locked = (id: string) => mode === 'add' && members.has(id)
  const visible = useMemo(() => {
    const words = query.trim().toLowerCase()
    return (options ?? []).filter((item) =>
      (!onlyMembers || members.has(item.id)) && (!words || item.name.toLowerCase().includes(words) || String(item.serial) === words))
  }, [options, query, onlyMembers, members])
  const selectable = visible.filter((item) => !locked(item.id)).map((item) => item.id)
  const chosenVisible = selectable.filter((id) => checked.has(id))
  const select = (ids: readonly string[], on: boolean) => setChecked((current) => {
    const next = new Set(current)
    for (const id of ids) {
      if (on) next.add(id)
      else next.delete(id)
    }
    return next
  })

  // 只算还在的配置：勾选后被删掉的不提交。
  const known = new Set((options ?? []).map((item) => item.id))
  const add = [...checked].filter((id) => known.has(id) && !members.has(id))
  const remove = mode === 'set' ? [...members.keys()].filter((id) => known.has(id) && !checked.has(id)) : []
  const affectedRunning = [...add, ...remove].filter((id) => running.has(id)).length
  const changes = add.length + remove.length

  const Panel = mode === 'set' ? SecondaryPanel : PrimaryPanel
  return (
    <Panel
      title={<span className="block truncate" title={title}>{title}</span>}
      description={mode === 'set' && t('勾上的配置装上最新版本，取消勾选的卸下；已装着的保持原来的版本。')}
      dirty={changes > 0}
      locked={busy}
      onClose={onClose}
      footer={({ close, requestClose }) => (
        <>
          {options !== null ? (
            <span className="text-muted-foreground mr-auto self-center text-xs tabular-nums">
              {mode === 'set'
                ? t('装上 {add} 个 · 卸下 {remove} 个', { add: add.length, remove: remove.length })
                : t('已选 {selected} 个 · {installed} 个已装', { selected: add.length, installed: members.size })}
              {affectedRunning ? ` · ${t('{count} 个正在运行，重新打开后生效', { count: affectedRunning })}` : ''}
            </span>
          ) : null}
          <Button variant="outline" disabled={busy} onClick={requestClose}>{t('取消')}</Button>
          <Button disabled={busy || !changes} aria-busy={busy} onClick={async () => {
            if (await onPick({ add, remove })) close()
          }}>
            {busy && <Spinner />}{mode === 'set' ? t('保存') : t('装到 {count} 个配置', { count: add.length })}
          </Button>
        </>
      )}
    >
      <div className="bg-popover sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 py-1">
        <InputGroup className="min-w-44 flex-1">
          <InputGroupAddon><SearchIcon aria-hidden="true" /></InputGroupAddon>
          <InputGroupInput type="search" aria-label={t('搜索配置')} placeholder={t('搜索名称或序号')} value={query}
            onChange={(event) => setQuery(event.target.value)} />
        </InputGroup>
        {mode === 'set' && members.size > 0 ? (
          <Label className="text-muted-foreground flex items-center gap-2 text-xs font-normal">
            <Switch size="sm" checked={onlyMembers} onCheckedChange={(value) => setOnlyMembers(Boolean(value))} />
            {t('只看已装上（{count}）', { count: members.size })}
          </Label>
        ) : null}
      </div>
      <div className="rounded-lg border p-1.5">
        <ListTable className="table-fixed" aria-label={t('配置')}>
          <ListTableHeader>
            <ListHeaderRow>
              <ListHead className="w-10 pl-3">
                <HeadCheckbox label={t('全选')} all={selectable.length > 0 && chosenVisible.length === selectable.length}
                  some={chosenVisible.length > 0} disabled={busy || !selectable.length}
                  onChange={(on) => select(selectable, on)} />
              </ListHead>
              <ListHead className="w-16">{t('序号')}</ListHead>
              <ListHead>{t('名称')}</ListHead>
            </ListHeaderRow>
          </ListTableHeader>
          <ListBody>
            {options === null ? (
              <ListEmpty colSpan={3}><Spinner className="mx-auto" /></ListEmpty>
            ) : visible.length ? visible.map((item) => {
              const member = members.get(item.id)
              const on = checked.has(item.id)
              return (
                <ListRow key={item.id} selected={on && !locked(item.id)} onToggle={busy || locked(item.id) ? undefined : () => select([item.id], !on)}>
                  <ListCell className="pl-3">
                    {locked(item.id)
                      ? <Checkbox aria-label={t('已装上')} checked disabled />
                      : <Checkbox disabled={busy} aria-label={t('选择 {name}', { name: item.name })} checked={on} onCheckedChange={(value) => select([item.id], Boolean(value))} />}
                  </ListCell>
                  <ListCell className="text-muted-foreground tabular-nums">{item.serial}</ListCell>
                  <ListCell>
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="truncate font-medium" title={item.name}>{item.name}</span>
                      {running.has(item.id) ? (
                        <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-xs">
                          <span aria-hidden className="bg-success size-1.5 rounded-full" />{t('运行中')}
                        </span>
                      ) : null}
                      <span className="ml-auto flex flex-wrap items-center gap-1.5">
                        {member ? (
                          <Badge variant="outline" className={member.outdated
                            ? 'border-warning/35 bg-warning/10 text-warning font-mono font-normal'
                            : 'text-muted-foreground font-mono font-normal'}>
                            {member.version}
                          </Badge>
                        ) : null}
                        {member && !on ? <Badge variant="destructive" className="font-normal">{t('将卸下')}</Badge> : null}
                        {!member && on ? <Badge variant="secondary" className="font-normal">{t('将装上')}</Badge> : null}
                      </span>
                    </span>
                  </ListCell>
                </ListRow>
              )
            }) : (
              <ListEmpty colSpan={3}>
                {error ? <ErrorToast message={t(error)} />
                  : t(query ? '没有匹配的配置' : onlyMembers ? '没有配置装着这个扩展' : '尚未创建配置')}
              </ListEmpty>
            )}
          </ListBody>
        </ListTable>
      </div>
    </Panel>
  )
}
