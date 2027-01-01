import { useRef, useState } from 'react'
import { Hand, Play, ShieldCheck } from 'lucide-react'
import { outcomeText } from './outcome'
import type { BrowserControl, BrowserProgress } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { Spinner } from '@solipaw/ui/components/spinner'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from '@/providers/desktop-provider'

const phases = {
  opening: '正在打开浏览器',
  selecting: '选择要操作的标签页',
  running: '正在执行浏览器任务',
  approval: '等待你确认操作',
  pausing: '正在暂停，请等待当前步骤结束',
  paused: '已暂停，可在浏览器中手动操作',
} as const
const actions = ['发送局部截图', '本机识别图片文字', '打开', '点击元素', '悬停元素', '等待文字出现', '填写元素', '选择选项', '向上滚动一页', '向下滚动一页',
  '读取当前页面', '读取页面区域', '续读当前页面', '续读页面区域']

type Props = Pick<BrowserControl, 'id' | 'scope'> & { progress: BrowserProgress; endpoint?: string }
  & ({ external: true } | { external?: false; replyId: string })

/** The token stays in memory. Remount for each request, so a response never enables an earlier approval. */
export function BrowserProgressPanel(props: Props) {
  const { id, scope, progress, endpoint } = props
  const { client } = useCore()
  const { t } = useLocale()
  const sent = useRef(false)
  const [pending, setPending] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const [revokeFailed, setRevokeFailed] = useState(false)
  const [extendBudget, setExtendBudget] = useState(false)
  const [failed, setFailed] = useState(false)
  const { phase, step, origin, requestId, description } = progress
  const selecting = phase === 'selecting'
  const approval = phase === 'approval'
  const paused = phase === 'paused'
  const collectionOffer = approval && !props.external ? progress.collectionOffer : undefined
  const collection = !props.external && progress.collection?.status === 'running' ? progress.collection : undefined
  const offer = approval && !props.external && !collectionOffer ? progress.paginationOffer : undefined
  const pagination = props.external ? undefined : progress.pagination
  const readGrant = props.external ? undefined : progress.readGrant
  const grantId = pagination?.id ?? readGrant?.id
  const label = actions.find(action => description === action || description?.startsWith(action + ' '))
  const recipient = progress.visual === 'ocr' ? '本机识别后，仅将文字和置信度发送至'
    : progress.visual === 'screenshot' ? '局部图片可能包含隐私信息，将发送至' : '页面快照将发送至'
  const detail = label ? t(label) + description!.slice(label.length) : description

  // Revoking a grant leaves any pending single-step decision open, with its own request ID.
  async function revoke() {
    if (props.external || !grantId || revoking) return
    setRevoking(true)
    setRevokeFailed(false)
    try {
      const result = await client.chat.control({
        scope, id, replyId: props.replyId, action: 'revokeGrant', requestId: grantId,
      })
      if (!result.ok) setRevokeFailed(true)
    } catch { setRevokeFailed(true) }
    finally { setRevoking(false) }
  }

  async function control(action: Exclude<BrowserControl['action'], 'revokeGrant'>, pageId?: string, grant?: 'reads' | 'pagination' | 'waiting' | 'collection') {
    const choosing = action === 'select'
    const deciding = action === 'approve' || action === 'reject'
    if (sent.current || (deciding && !approval) || ((deciding || choosing) && !requestId)) return
    if (action === 'approve' && !!collectionOffer !== (grant === 'collection')) return
    const available = { reads: progress.canTrustReads, waiting: progress.canTrustWait, pagination: offer, collection: collectionOffer }
    if (grant && (props.external || action !== 'approve' || !available[grant])) return
    if ((choosing || action === 'approve') && !endpoint) return
    if (choosing && (!selecting || !pageId || !progress.tabs?.some(tab => tab.id === pageId))) return
    sent.current = true
    setPending(true)
    try {
      const input = { scope, id, action, ...((deciding || choosing) && { requestId }), ...(choosing && { pageId }) }
      const result = props.external ? await client.external.control(input) : await client.chat.control({
        ...input, replyId: props.replyId, ...(grant === 'reads' && { trustReads: true as const }),
        ...(grant === 'collection' && { grantCollection: true as const }),
        ...(grant === 'waiting' && { grantWaiting: true as const }),
        ...(grant === 'pagination' && { grantPagination: true as const }),
        ...(action === 'approve' && grant !== 'pagination' && !collectionOffer && progress.extraRequestsOffered && extendBudget && { extendBudget: true as const }),
      })
      if (!result.ok) setFailed(true)
    } catch {
      // A lost response cannot safely be retried. The composer still exposes Stop.
      setFailed(true)
    }
  }

  return (
    <section data-testid="browser-agent-progress" data-phase={phase}
      className="border-border bg-card mb-2 space-y-2 rounded-xl border p-3 text-sm shadow-sm">
      <div role="status" className="flex min-w-0 flex-wrap items-center gap-2 font-medium">
        {approval || selecting ? <ShieldCheck className="text-primary size-4" /> : paused
          ? <Hand className="text-primary size-4" /> : <Spinner className="size-4" />}
        {t(collection && phase === 'running' ? '正在采集表格' : phases[phase])}
        {step > 0 && <span className="text-muted-foreground text-xs font-normal">{t('第 {step} 步', { step })}</span>}
      </div>
      {progress.remainingRequests !== undefined && progress.remainingRequests <= 4 &&
        <p className="text-muted-foreground text-xs">{t('剩余模型请求 {count} 次', { count: progress.remainingRequests })}</p>}
      {progress.outcome && progress.outcome !== 'idle' && progress.outcome !== 'observed' &&
        <p data-testid="browser-outcome" className="text-muted-foreground text-xs">{t(outcomeText[progress.outcome])}</p>}
      {(selecting || approval) && !collectionOffer && (
        <p className="text-muted-foreground text-xs wrap-anywhere">
          {endpoint ? <>{t(recipient)} <bdi dir="ltr" className="font-medium">{endpoint}</bdi></> : t('原模型不可用，请重新选择模型。')}
        </p>
      )}
      {origin && <p className="text-muted-foreground text-xs wrap-anywhere">
        {t('当前页面')} · <bdi dir="ltr">{origin}</bdi>
      </p>}
      {detail && !collectionOffer && !collection && <p className="max-h-24 overflow-auto whitespace-pre-wrap wrap-anywhere">
        <bdi>{detail.replace(/[\u202a-\u202e\u2066-\u2069]/gu, '')}</bdi>
      </p>}
      {collectionOffer && (
        <div className="bg-muted space-y-1.5 rounded-lg p-3 text-xs leading-5" data-testid="collection-offer">
          <p className="text-sm font-medium">{t('采集 {columns} 列表格，含当前页最多 {pages} 页', { columns: collectionOffer.columns, pages: collectionOffer.pages })}</p>
          {collectionOffer.destination && <>
            <bdi dir="ltr" className="block max-h-20 overflow-auto font-mono wrap-anywhere select-text">{collectionOffer.destination}</bdi>
            <p>{t('请确认地址里的数字是页码。将在当前标签页直接打开同源地址，页码每次加 1，不触发链接点击。')}</p>
          </>}
          <p>{t('首张快照已获准发送。采集过程仅向当前模型发送统计信息。')}
            {endpoint && <> <bdi dir="ltr">{endpoint}</bdi></>}</p>
          <p>{t('若本轮另行授权数据工具，还可能向模型发送列名和分组统计。')}</p>
          <p className="text-muted-foreground">{t('本机内存最多保留最近 8 份表格，每份最长 30 分钟。退出、切换工作空间、删除对话或撤销插件权限会清除数据。')}</p>
        </div>
      )}
      {collection && (
        <div className="space-y-1.5" data-testid="collection-progress">
          <p role="status" className="text-xs tabular-nums">{t('已采集 {pages}/{requested} 页 · {rows} 行 · {duplicates} 行重复', {
            pages: collection.pages, requested: collection.requested, rows: collection.rows, duplicates: collection.duplicates,
          })}</p>
          <progress className="block h-1.5 w-full accent-primary" max={collection.requested} value={collection.pages} />
          <p className="text-muted-foreground text-xs">{t('停止采集或接管后，已采集的完整页面仍可导出。')}</p>
        </div>
      )}
      {offer && (
        <div className="bg-muted space-y-1 rounded-lg p-2.5 text-xs leading-5" data-testid="browser-agent-pagination-offer">
          <p className="font-medium">{t('下一页（第 {page} 页）', { page: offer.next })}</p>
          <bdi dir="ltr" className="block max-h-20 overflow-auto font-mono wrap-anywhere select-text">{offer.destination}</bdi>
          <p>{t('地址中的数字可能是记录编号，请先确认它代表页码。批准一次会点击链接。连续翻页将直接打开后续地址，并将每页文字快照发送给当前模型。')}</p>
          <p className="text-muted-foreground">{t('本轮仅在当前标签页打开同源链接，地址中只有页码逐次加 1，含本次最多翻 {count} 次。暂停或偏离分页路径即失效。', { count: offer.limit })}</p>
        </div>
      )}
      {grantId && (
        <div className="bg-muted flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs">
          <span role="status">{pagination ? t('本轮自动翻页剩余 {count} 次', { count: pagination.remaining })
            : readGrant?.waiting ? t('本轮已允许同页等待和读取，跳转或接管后失效。')
              : t('本轮已允许读取当前页面，跳转或接管后失效。')}</span>
          <Button size="sm" variant="outline" data-testid={collection ? 'collection-stop' : pagination ? 'browser-agent-revoke-pagination' : 'browser-agent-revoke-reads'}
            disabled={revoking} onClick={() => void revoke()}>{collection ? t('停止采集') : pagination ? t('撤销连续翻页') : t('撤销同页授权')}</Button>
          {revokeFailed && <p role="alert" className="text-destructive w-full">{t('无法确认撤销结果，请暂停或停止任务。')}</p>}
        </div>
      )}
      {selecting && (
        <div role="group" aria-label={t(phases.selecting)} className="max-h-40 space-y-1 overflow-auto py-1">
          {progress.tabs?.map(tab => (
            <Button key={tab.id} type="button" variant="outline" size="sm"
              data-testid={'browser-agent-tab-' + tab.position} disabled={pending || !requestId || !endpoint}
              className="h-auto min-h-8 w-full justify-start whitespace-normal" onClick={() => void control('select', tab.id)}>
              <span className="text-muted-foreground shrink-0 tabular-nums">{t('标签页 {position}', { position: tab.position })}</span>
              <bdi dir="ltr" className="min-w-0 text-left wrap-anywhere">{tab.origin}</bdi>
            </Button>
          ))}
        </div>
      )}
      {approval && !props.external && !collectionOffer && progress.extraRequestsOffered && (
        <label className="flex items-center gap-2 text-xs">
          <Checkbox data-testid="browser-agent-extend-budget" checked={extendBudget} disabled={pending || !requestId || !endpoint}
            onCheckedChange={checked => setExtendBudget(checked)} />
          {t('允许本轮最多追加 {count} 次模型请求，可能产生额外费用。', { count: progress.extraRequestsOffered })}
        </label>
      )}
      {failed && <p role="alert" className="text-destructive text-xs">{t('无法确认操作结果，请停止任务并核实当前页面。')}</p>}
      {(approval || phase === 'running' || paused) && (
        <div className="flex flex-wrap gap-2">
          {approval && <>
            {collectionOffer ? <Button size="sm" data-testid="collection-approve" disabled={pending || revoking || !requestId || !endpoint}
              onClick={() => void control('approve', undefined, 'collection')}>{t('批准本次采集')}</Button>
              : <Button size="sm" data-testid="browser-agent-approve" disabled={pending || revoking || !requestId || !endpoint}
              onClick={() => void control('approve')}>{t('批准一次')}</Button>}
            {offer && <Button size="sm" variant="outline" data-testid="browser-agent-grant-pagination"
              disabled={pending || !requestId || !endpoint} onClick={() => void control('approve', undefined, 'pagination')}>
              {t('本轮允许连续翻页')}
            </Button>}
            {progress.canTrustWait && !props.external && !collectionOffer && <Button size="sm" variant="outline" data-testid="browser-agent-wait"
              disabled={pending || revoking || !requestId || !endpoint} onClick={() => void control('approve', undefined, 'waiting')}>
              {t('本轮允许同页等待和读取')}
            </Button>}
            {progress.canTrustReads && !props.external && !collectionOffer && <Button size="sm" variant="outline" data-testid="browser-agent-reads"
              disabled={pending || revoking || !requestId || !endpoint} onClick={() => void control('approve', undefined, 'reads')}>
              {t('本轮允许读取当前页')}
            </Button>}
            <Button size="sm" variant="destructive" data-testid="browser-agent-reject" disabled={pending || !requestId}
              onClick={() => void control('reject')}>{t('拒绝并停止')}</Button>
          </>}
          {paused ? (
            <Button size="sm" data-testid="browser-agent-resume" disabled={pending}
              onClick={() => void control('resume')}><Play />{t('继续执行')}</Button>
          ) : (
            <Button size="sm" variant="outline" data-testid="browser-agent-pause" disabled={pending}
              onClick={() => void control('pause')}><Hand />{t('暂停并接管')}</Button>
          )}
        </div>
      )}
    </section>
  )
}
