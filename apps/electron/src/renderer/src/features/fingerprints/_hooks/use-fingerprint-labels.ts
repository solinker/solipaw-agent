import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FingerprintAnnotation, FingerprintLabel, FingerprintLabelKind } from '@solipaw/api'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'
import { useWorkspace } from '@/providers/desktop-provider'
import { errorToast } from '@/hooks/use-error-toast'

const message = (cause: unknown) => (cause instanceof Error ? cause.message : '操作失败')

export type FingerprintBulkLabelPatch = { statusId: string | null } | { tagDelta: { add: string[]; remove: string[] } }

/**
 * 配置管理的状态和标签：通过 Core 访问当前工作空间。
 * `ids` 是当前页的配置，换页或列表重读后跟着重读它们的记号。改状态、标签先改界面再提交，失败时退回并提示。
 */
export function useFingerprintLabels(ids: readonly string[], enabled: boolean) {
  const workspace = useWorkspace()
  const { t } = useLocale()
  const [labels, setLabels] = useState<FingerprintLabel[]>([])
  const [version, setVersion] = useState(0)
  const [catalog, setCatalog] = useState<{ version: number; status: 'ready' | 'error' }>()
  const [marksVersion, setMarksVersion] = useState(0)
  const marksEpoch = useRef(0)
  const loadStatus = enabled && catalog?.version === version ? catalog.status : 'loading'
  const [annotations, setAnnotations] = useState<Record<string, FingerprintAnnotation>>({})
  const fail = useCallback((cause: unknown) => toast.add({ ...errorToast, title: t(message(cause)) }), [t])

  useEffect(() => {
    if (!enabled) return
    let active = true
    workspace.fingerprintLabels.list().then((items) => {
      if (!active) return
      setLabels(items)
      setCatalog({ version, status: 'ready' })
    }, (error) => {
      if (!active) return
      setCatalog({ version, status: 'error' })
      fail(error)
    })
    return () => { active = false }
  }, [enabled, fail, version])

  useEffect(() => {
    if (!enabled || !ids.length) return
    let active = true
    const epoch = marksEpoch.current
    const batches = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100))
    Promise.all(batches.map(ids => workspace.fingerprintLabels.annotations({ ids }))).then((rows) => {
      const found = rows.flat()
      if (!active || epoch !== marksEpoch.current) return
      setAnnotations((known) => ({ ...known, ...Object.fromEntries(found.map((item) => [item.id, item])) }))
    }, (error) => active && epoch === marksEpoch.current && fail(error))
    return () => { active = false }
  }, [enabled, ids, fail, marksVersion, version])

  const byId = useMemo(() => new Map(labels.map((label) => [label.id, label])), [labels])
  const statuses = useMemo(() => labels.filter((label) => label.kind === 'status'), [labels])
  const tags = useMemo(() => labels.filter((label) => label.kind === 'tag'), [labels])

  /** 新建（省略 `id`）或改名、改色；成功返回保存后的，失败提示并返回 null。 */
  const saveLabel = useCallback(async (input: { id?: string; kind: FingerprintLabelKind; name: string; color: string }) => {
    try {
      const saved = await workspace.fingerprintLabels.save(input)
      setLabels((known) => (known.some((label) => label.id === saved.id)
        ? known.map((label) => (label.id === saved.id ? saved : label))
        : [...known, saved]))
      return saved
    } catch (cause) {
      fail(cause)
      return null
    }
  }, [fail])

  const removeLabel = useCallback(async (id: string) => {
    try {
      await workspace.fingerprintLabels.remove({ id })
      setLabels((known) => known.filter((label) => label.id !== id))
      setAnnotations((known) => Object.fromEntries(Object.entries(known).map(([key, item]) => [key, {
        ...item, statusId: item.statusId === id ? null : item.statusId, tagIds: item.tagIds.filter((tag) => tag !== id),
      }])))
    } catch (cause) {
      fail(cause)
    }
  }, [fail])

  /** 设状态（null 清掉）、整组换标签和/或改备注（备注的新值由调用方重读列表拿到）。成功返回 true。 */
  const annotate = useCallback(async (
    targets: readonly string[],
    patch: { statusId?: string | null; tagIds?: string[]; remark?: string }
  ) => {
    const { remark: _remark, ...marks } = patch
    let before: Record<string, FingerprintAnnotation> = {}
    setAnnotations((known) => {
      before = known
      const next = { ...known }
      for (const id of targets) next[id] = { ...(known[id] ?? { id, statusId: null, tagIds: [] }), ...marks }
      return next
    })
    try {
      const saved = await workspace.fingerprintLabels.annotate({ ids: [...targets], ...patch })
      setAnnotations((known) => ({ ...known, ...Object.fromEntries(saved.map((item) => [item.id, item])) }))
      return true
    } catch (cause) {
      setAnnotations((known) => {
        const next = { ...known }
        for (const id of targets) {
          if (before[id]) next[id] = before[id]!
          else delete next[id]
        }
        return next
      })
      fail(cause)
      return false
    }
  }, [fail])

  /** Bulk tags are a server-side delta. Do not guess another window's current tag assignments. */
  const annotateBulk = useCallback(async (targets: readonly string[], patch: FingerprintBulkLabelPatch) => {
    const ids = [...new Set(targets)]
    try {
      const saved = await workspace.fingerprintLabels.annotate({ ids, ...patch })
      const byId = new Map(saved.map(row => [row.id, row]))
      if (byId.size !== ids.length || ids.some(id => !byId.has(id))) throw new Error('未能确认批量更新，请重试。')
      marksEpoch.current++
      setAnnotations(known => ({ ...known, ...Object.fromEntries(byId) }))
      setMarksVersion(value => value + 1)
      return { ok: true as const }
    } catch (cause) {
      // A lost response is not proof the update failed on the server. Refresh both marks and definitions.
      marksEpoch.current++
      setVersion(value => value + 1)
      return { ok: false as const, message: message(cause) }
    }
  }, [])

  return { labels, byId, statuses, tags, annotations, saveLabel, removeLabel, annotate, annotateBulk, loadStatus,
    reload: () => setVersion((value) => value + 1) }
}

export type FingerprintLabels = ReturnType<typeof useFingerprintLabels>
