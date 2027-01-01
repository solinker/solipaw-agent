import { useParams, useSearchParams } from 'react-router-dom'
import type { ChatHistory, ModelCatalog } from '@solipaw/api/desktop'
import { useLocale } from '@/i18n/locale-provider'
import { useCoreQuery } from '@/providers/desktop-provider'
import { Button } from '@solipaw/ui/components/button'
import { Spinner } from '@solipaw/ui/components/spinner'
import { NewConversation } from './new-conversation'
import { useChats } from './provider'
import { useChatRuns } from './runs'

const empty: ChatHistory = { messages: [], selection: null }

function Loading({ error, refresh }: { error?: string; refresh: () => void }) {
  const { t } = useLocale()
  return (
    <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-3 text-sm">
      {error ? <><p role="alert">{t(error)}</p><Button size="sm" variant="outline" onClick={refresh}>{t('重新加载')}</Button></> : <Spinner />}
    </div>
  )
}

function ExistingConversation({ id, catalog }: { id: string; catalog: ModelCatalog }) {
  const { t } = useLocale()
  const { drafts } = useChats()
  const { histories } = useChatRuns()
  const live = histories[id]
  const scope = catalog.scope
  const query = useCoreQuery(async client => {
    // The start event already includes the full history and a cleared input.
    if (live) return { message: '', history: live }
    const draft = await client.chat.get({ id, scope })
    if (!draft) return null
    return { message: draft.message, history: await client.chat.history({ id, scope }) }
  }, [scope, id])
  const summary = drafts.find(item => item.id === id)
  if (!live && query.status !== 'ready') return <Loading error={query.error} refresh={query.refresh} />
  const history = live ?? query.data?.history
  if (!summary || !history) return <p className="text-muted-foreground p-6 text-sm">{t('对话不存在或已删除。')}</p>
  return <NewConversation catalog={catalog} draft={{ ...summary, message: live ? '' : query.data?.message ?? '' }} history={history} />
}

export function ChatPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const { error, scope, refresh, groups } = useChats()
  const catalog = useCoreQuery(client => client.models.list())
  if (!scope) return <Loading error={error} refresh={refresh} />
  if (!catalog.data || catalog.data.scope !== scope) return <Loading
    error={catalog.error ?? (catalog.data && '窗口已切换工作空间，请重新打开对话。')}
    refresh={() => { refresh(); catalog.refresh() }} />
  if (id) return <ExistingConversation key={scope + id} id={id} catalog={catalog.data} />
  const initialGroupId = groups.find(group => group.id === params.get('group'))?.id
  return <NewConversation key={initialGroupId ?? ''} initialGroupId={initialGroupId} catalog={catalog.data} history={empty} />
}
