import { useAccount } from '@/providers/account-provider'
import { ErrorToast } from '@/hooks/use-error-toast'
import { useRef, useState, type RefObject } from 'react'
import { ArrowUpRightIcon, CheckCircleIcon, FileSpreadsheetIcon } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { MAX_FINGERPRINT_LABELS, type ServerOutputs } from '@solipaw/api'
import type { FingerprintProfile } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Textarea } from '@solipaw/ui/components/textarea'
import { useLocale } from '@/i18n/locale-provider'
import { useWorkspace } from '@/providers/desktop-provider'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'
import { checkImport, readProfileFile, readProfileText, tooManyTags, type ImportPreview } from '../_lib/profile-import'
import { saveImport, type ImportFailure, type ImportItem } from '../_lib/profile-import-save'
import { nextLabelColor } from './fingerprint-labels'

type Preview = ImportPreview & ServerOutputs['fingerprints']['capacity']
type Result = { total: number; failures: ImportFailure[] }

export function ProfileImportDialog({
  state, tags, prepareCreate, returnFocus, onClose, onSaved,
}: {
  state: Pick<BrowserSettingsState, 'available' | 'busy' | 'data' | 'commandAll'>
  tags: string[]
  prepareCreate: () => Promise<((name: string) => FingerprintProfile) | null>
  returnFocus: RefObject<HTMLButtonElement | null>
  onClose: () => void
  onSaved: () => void
}) {
  const workspace = useWorkspace()
  const local = useAccount().location === 'local'
  const { t } = useLocale()
  const navigate = useNavigate()
  const file = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [chosen, setChosen] = useState(new Set<number>())
  const [withTags, setWithTags] = useState(true)
  const [error, setError] = useState('')
  const [needsKernel, setNeedsKernel] = useState(false)
  const [working, setWorking] = useState<'reading' | 'saving' | null>(null)
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const pending = useRef(false)
  const busy = Boolean(working || state.busy || !state.available)
  const rows = preview?.rows ?? []
  const issues = checkImport(rows, state.data?.options ?? [], withTags)
  const selected = rows.filter((_, index) => chosen.has(index) && !issues[index])
  const excessTags = withTags && tooManyTags(selected, tags)
  const remaining = preview?.remaining ?? rows.length
  const full = selected.length >= remaining
  const reset = () => {
    setPreview(null)
    setChosen(new Set())
    setError('')
    setNeedsKernel(false)
  }
  const load = async (read: () => Promise<ImportPreview>) => {
    if (pending.current || busy) return
    pending.current = true
    setWorking('reading')
    reset()
    setError('')
    try {
      const data = await read()
      if (!data.rows.length) throw new Error('没有可预览的环境，请检查来源。')
      const capacity = await workspace.fingerprints.capacity()
      setPreview({ ...data, ...capacity })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取配置，请重试。')
    } finally {
      pending.current = false
      setWorking(null)
    }
  }
  const submit = async () => {
    if (pending.current || busy) return
    pending.current = true
    setWorking('saving')
    setProgress(0)
    setError('')
    setNeedsKernel(false)
    let batch: ImportItem[] = []
    try {
      if (result) batch = result.failures
      else {
        const create = await prepareCreate()
        if (!create) {
          setNeedsKernel(true)
          return
        }
        batch = selected.map(({ name, tags }) => ({
          profile: { ...create(name), sync: [] },
          tags: withTags ? tags : [],
        }))
      }
      const failures = await saveImport(batch, workspace, state.commandAll, nextLabelColor, setProgress)
      setResult({ total: result?.total ?? batch.length, failures })
      onSaved()
    } catch (cause) {
      // 保留本轮生成的 ID。服务端已经提交但回执丢失时，重试会先查这些 ID。
      if (batch.length && !result) setResult({
        total: batch.length,
        failures: batch.map((item) => ({ ...item, saved: false, message: '未能确认保存结果，请重试。' })),
      })
      setError(cause instanceof Error ? cause.message : '无法保存配置，请重试。')
    } finally {
      pending.current = false
      setWorking(null)
    }
  }
  const retryCount = result?.failures.length ?? 0
  const created = result ? result.total - result.failures.filter((item) => !item.saved).length : 0
  const canSave = !busy && (result ? retryCount > 0 : selected.length > 0 && selected.length <= remaining && !excessTags)
  return (
    <Dialog open onOpenChange={(open) => !open && !pending.current && onClose()}>
      <DialogContent finalFocus={returnFocus} showCloseButton={!working} className="max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-2xl">
        <DialogHeader className="min-w-0 pr-7">
          <DialogTitle>{t('从表格导入配置')}</DialogTitle>
          <DialogDescription>
            {t(local ? '所选名称和标签仅保存在本机。' : '仅将所选名称和标签保存到巧狸账号。原文件留在本机。')}
          </DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4 overflow-y-auto overscroll-contain p-1">
          {working === 'saving' ? (
            <p role="status" className="text-muted-foreground flex items-center gap-2 py-8">
              <Spinner />{t('正在新建配置并保存标签，请保持此窗口打开。')}
            </p>
          ) : result ? (
            <>
              <div role="status" className="flex items-center gap-2 font-medium">
                <CheckCircleIcon className="text-success size-4" />
                {t('已新建 {count} 个配置，{failed} 项待处理', { count: created, failed: retryCount })}
              </div>
              {result.failures.map(({ profile, message }) => (
                <p key={profile.id} className="text-destructive text-xs wrap-anywhere">{profile.name} · {t(message)}</p>
              ))}
              {!!created && <p className="text-muted-foreground text-sm">{t('回到配置管理，选择新配置并点「启动」即可试用。')}</p>}
            </>
          ) : (
            <>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{t('从表格批量新建')}</p>
                  <Input ref={file} type="file" tabIndex={-1} aria-label={t('选择表格')} className="hidden" accept=".xlsx,.csv,.tsv"
                    onChange={(event) => {
                      const selectedFile = event.target.files?.[0]
                      event.target.value = ''
                      if (selectedFile) void load(() => readProfileFile(selectedFile))
                    }} />
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => file.current?.click()}>
                    <FileSpreadsheetIcon />{t('选择表格')}
                  </Button>
                </div>
                <p className="text-muted-foreground text-xs">
                  {t('支持 CSV、TSV 和 XLSX 首张可见工作表，最多 2 MB、1000 行。首行包含名称，分组和标签可选。')}
                </p>
                <Textarea aria-label={t('粘贴表格')} className="min-h-10 resize-none" rows={1} disabled={busy}
                  readOnly placeholder={t('或在此粘贴带表头的 Excel 选区')}
                  onPaste={(event) => {
                    event.preventDefault()
                    const text = event.clipboardData.getData('text/plain')
                    void load(async () => readProfileText(text, text.includes('\t')))
                  }} />
              </div>
              {working === 'reading' && <p className="flex items-center gap-2" role="status"><Spinner />{t('读取中…')}</p>}
              {preview && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="font-normal">
                      <Checkbox checked={withTags} disabled={busy} onCheckedChange={(value) => {
                        setWithTags(value)
                        setChosen(new Set())
                      }} />
                      {t('保留标签并将分组转为标签')}
                    </Label>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
                      setChosen(new Set(selected.length ? [] : issues.flatMap((issue, i) => issue ? [] : [i]).slice(0, remaining)))
                    }}>
                      {t(selected.length ? '取消全选' : '选择可新建项')}
                    </Button>
                  </div>
                  {preview.ignoredColumns > 0 && <p className="text-muted-foreground text-xs">
                    {t('已忽略 {count} 个无关列，仅导入下方所选内容。', { count: preview.ignoredColumns })}
                  </p>}
                  <div className="max-h-60 divide-y overflow-y-auto rounded-lg border">
                    {rows.map(({ name, tags }, index) => (
                      <Label key={index} className="grid grid-cols-[auto_1fr_auto] gap-3 px-3 py-2 font-normal">
                        <Checkbox checked={chosen.has(index) && !issues[index]} aria-label={name || t('未命名环境')}
                          disabled={busy || Boolean(issues[index]) || (full && !chosen.has(index))}
                          onCheckedChange={(checked) => setChosen((current) => {
                            const next = new Set(current)
                            if (checked) next.add(index)
                            else next.delete(index)
                            return next
                          })} />
                        <span className="min-w-0 truncate" title={name}>{name || t('未命名环境')}
                          {withTags && tags.length > 0 && <span className="text-muted-foreground block truncate text-xs" title={tags.join(' · ')}>{tags.join(' · ')}</span>}
                        </span>
                        <span className="text-muted-foreground max-w-32 text-xs">{t(issues[index] || '可新建')}</span>
                      </Label>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
          {needsKernel && (
            <Button variant="link" onClick={() => navigate('/settings/browsers?tab=kernels')}>
              {t('请先到设置下载内置内核')}<ArrowUpRightIcon />
            </Button>
          )}
          {error && <ErrorToast message={t(error)} />}
          {!result && excessTags && <p className="text-destructive text-xs" role="alert">
            {t('标签总数不能超过 {count} 个，请减少选择或取消导入标签。', { count: MAX_FINGERPRINT_LABELS })}
          </p>}
        </div>
        <DialogFooter className="items-stretch sm:items-center">
          {!result && preview && preview.remaining !== null && <span className="text-muted-foreground mr-auto text-xs" role="status">
            {preview.limiting === 'paused' ? t('当前账号已暂停新建配置')
              : t(preview.limiting === 'daily' ? '今日还可新建 {count} 个配置（UTC）' : '配置总数还剩 {count} 个名额', { count: remaining })}
          </span>}
          <Button variant="outline" disabled={Boolean(working)} onClick={onClose}>{t(result ? '返回配置管理' : '取消')}</Button>
          {(!result || retryCount > 0) && (
            <Button disabled={!canSave} onClick={() => void submit()}>
              {working === 'saving' ? <><Spinner />{t('已处理 {count} 项', { count: progress })}</>
                : result ? t('重试 {count} 项', { count: retryCount }) : t('确认新建 {count} 个', { count: selected.length })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
