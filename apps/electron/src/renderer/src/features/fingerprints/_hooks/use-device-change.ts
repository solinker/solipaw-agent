import { useState, type Dispatch, type SetStateAction } from 'react'
import { deviceFields, planDeviceChange, replaceDevice } from '../_lib/device-change'
import { withEngine, sameDraft, type FingerprintDraft } from '@solipaw/contracts'

export function useDeviceChange(
  draft: FingerprintDraft,
  setDraft: Dispatch<SetStateAction<FingerprintDraft>>,
  isNew: boolean
) {
  const [baseline, setBaseline] = useState(() => deviceFields(draft))
  const [pending, setPending] = useState<ReturnType<typeof planDeviceChange> | null>(null)
  const [undo, setUndo] = useState<{ before: FingerprintDraft; baseline: FingerprintDraft } | null>(
    null
  )
  const [revision, setRevision] = useState(0)
  const apply = (next: FingerprintDraft, origin = next) => {
    setDraft((current) => replaceDevice(current, next))
    setBaseline(origin)
    setPending(null)
    setRevision((value) => value + 1)
  }
  const commit = ({ before, after }: ReturnType<typeof planDeviceChange>) => {
    setUndo({ before, baseline })
    apply(after)
  }
  return {
    revision,
    pending,
    manualScreen: !sameDraft(draft.display, baseline.display),
    originalDisplay: baseline.display,
    request(next: FingerprintDraft) {
      const change = planDeviceChange(draft, next, baseline)
      if (sameDraft(change.before, change.after)) return
      // 已保存的配置没有记录逐字段来源，不猜测哪些是用户的覆盖值。
      if (change.overwritten.length || (!isNew && (!undo || change.seedChanged))) setPending(change)
      else commit(change)
    },
    cancel: () => setPending(null),
    confirm: () => pending && commit(pending),
    undo: undo
      ? () => {
          apply(undo.before, undo.baseline)
          setUndo(null)
        }
      : null,
    edited() {
      setUndo(null)
    },
    changeKernel(engine: string, initialDevice?: FingerprintDraft) {
      setBaseline(initialDevice ? deviceFields(initialDevice) : withEngine(baseline, engine))
      setUndo(null)
      setPending(null)
      setRevision((value) => value + 1)
    },
  }
}
