import { ActionBarPrimitive, MessagePrimitive, ThreadPrimitive, useAuiState, type ThreadMessageLike } from '@assistant-ui/react'
import { MarkdownTextPrimitive, type MarkdownTextPrimitiveProps } from '@assistant-ui/react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, Copy, RotateCcw } from 'lucide-react'
import type { ChatMessage } from '@solipaw/api/desktop'
import { buttonVariants } from '@solipaw/ui/components/button'
import { Spinner } from '@solipaw/ui/components/spinner'
import { SolipawLogo } from '@solipaw/ui/components/solipaw-logo'
import { useLocale } from '@/i18n/locale-provider'
import { outcomeText } from './outcome'
import { DataResultCard } from './data-result'
import { TaskTableResult } from './task-table'
import { ExportableTable } from './table-export-button'

export function convertMessage(message: ChatMessage): ThreadMessageLike {
  const base = { id: message.id, role: message.role, content: message.text, createdAt: new Date(message.createdAt) }
  if (message.role === 'user') return base
  return {
    ...base,
    metadata: { custom: { dataResult: message.dataResult, collection: message.collection, model: message.selection?.modelId, usedTools: !!message.pluginIds?.length, browserSteps: message.browserSteps, browserCheckpoint: message.browserCheckpoint } },
    status: message.status === 'streaming' ? { type: 'running' }
      : message.status === 'stopped' ? { type: 'incomplete', reason: 'cancelled' }
        : message.status === 'error' ? { type: 'incomplete', reason: 'error', error: message.error ?? '回复中断，请重试。' }
          : { type: 'complete', reason: 'stop' },
  }
}

// Model output is untrusted. No network resources are fetched while rendering it.
const components: MarkdownTextPrimitiveProps['components'] = {
  img: ({ alt }) => <span className="text-muted-foreground">{alt}</span>,
  a: ({ children, href }) => {
    const url = href && URL.parse(href)
    if (!url || url.protocol !== 'https:' || url.username || url.password) return <>{children}</>
    return <a href={url.href} target="_blank" rel="noopener noreferrer" title={url.href}
      className="text-link underline underline-offset-2">{children}</a>
  },
  table: ExportableTable,
}

function Markdown() {
  return (
    <MarkdownTextPrimitive
      skipHtml defer smooth={false} components={components} remarkPlugins={[remarkGfm]}
      className="space-y-3 leading-7 wrap-anywhere [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.9em] [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_hr]:border-border [&_li+li]:mt-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-auto [&_pre]:rounded-xl [&_pre]:border [&_pre]:bg-muted [&_pre]:p-4 [&_pre]:leading-6 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_:is(td,th)]:border [&_:is(td,th)]:px-3 [&_:is(td,th)]:py-1.5 [&_th]:bg-muted [&_ul]:list-disc [&_ul]:pl-6"
    />
  )
}

const action = buttonVariants({ variant: 'ghost', size: 'icon-sm', className: 'text-muted-foreground hover:text-foreground' })

function CopyMessage() {
  const { t } = useLocale()
  const copied = useAuiState(s => s.message.isCopied)
  const label = t(copied ? '已复制' : '复制消息')
  return <ActionBarPrimitive.Copy aria-label={label} title={label} className={action}>
    {copied ? <Check /> : <Copy />}
  </ActionBarPrimitive.Copy>
}

function UserMessage() {
  return <MessagePrimitive.Root className="group flex flex-col items-end gap-1" data-testid="user-message">
    <div className="bg-primary/10 text-foreground max-w-[88%] rounded-2xl rounded-br-md px-4 py-2.5 leading-6 wrap-anywhere select-text">
      <MessagePrimitive.Parts />
    </div>
    <ActionBarPrimitive.Root className="opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
      <CopyMessage />
    </ActionBarPrimitive.Root>
  </MessagePrimitive.Root>
}

type ThreadKeys = { scope: string; id: string }

function AssistantMessage({ scope, id }: ThreadKeys) {
  const { t } = useLocale()
  const { id: replyId, role, content, status, isLast, metadata } = useAuiState(s => s.message)
  if (role !== 'assistant') return null
  const dataResult = metadata.custom.dataResult as ChatMessage['dataResult']
  const collection = metadata.custom.collection as ChatMessage['collection']
  const model = metadata.custom.model
  const usedTools = metadata.custom.usedTools === true
  const checkpoint = metadata.custom.browserCheckpoint as ChatMessage['browserCheckpoint']
  const steps = metadata.custom.browserSteps as ChatMessage['browserSteps']
  const incomplete = status.type === 'incomplete'
  const error = incomplete && status.reason === 'error'
  const uncertain = checkpoint && (checkpoint.uncertain > 0 || (incomplete && checkpoint.outcome === 'pending'))
  const warning = checkpoint?.stale
    ? (error ? undefined : t('页面已变化，请重新读取并核对结果。'))
    : uncertain ? t(outcomeText.uncertain)
      : checkpoint?.outcome === 'unchanged' ? t('操作后未观察到页面变化，请先核对结果，避免重复提交。') : undefined
  const reload = t(incomplete ? '重试' : '重新生成')
  return (
    <MessagePrimitive.Root data-testid="assistant-message" className="min-w-0 space-y-2">
      <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs font-medium">
        <SolipawLogo variant="mono" className="text-primary size-[18px]" />
        <span className="truncate">{typeof model === 'string' ? model : t('助手')}</span>
        {usedTools && steps && (
          <span className="shrink-0" data-testid="browser-agent-counts">
            {t('已读取 {snapshots} 次 · 已操作 {actions} 次', steps)}
          </span>
        )}
        {!!checkpoint?.automaticPages && <span data-testid="browser-agent-automatic-pages">
          {t('已自动翻页 {count} 次', { count: checkpoint.automaticPages })}
        </span>}
        {status.type === 'running' && <Spinner aria-label={t('正在生成')} className="size-3.5" />}
      </div>
      {checkpoint && (warning || checkpoint.blocked > 0) && (
        <div className="text-muted-foreground mt-1 text-xs" data-testid="browser-agent-result">
          {warning && <p>{warning}</p>}
          {checkpoint.blocked > 0 && <p>{t('已阻止 {count} 次重复操作', { count: checkpoint.blocked })}</p>}
        </div>
      )}
      {collection && status.type !== 'running' && (
        <TaskTableResult key={replyId} target={{ scope, id, replyId }} stats={collection} />
      )}
      {dataResult && status.type !== 'running' && (
        <DataResultCard key={'data-' + replyId} target={{ scope, id, replyId }} result={dataResult} />
      )}
      <div className="select-text"><MessagePrimitive.Parts components={{ Text: Markdown }} /></div>
      {incomplete && (error
        ? <p role="alert" className="text-destructive text-sm">{t(typeof status.error === 'string' ? status.error : '回复中断，请重试。')}</p>
        : <p className="text-muted-foreground text-xs">{t('已停止生成')}</p>)}
      <ActionBarPrimitive.Root hideWhenRunning className="-ml-1.5 flex gap-0.5">
        {content.length > 0 && <CopyMessage />}
        {isLast && !usedTools && (
          <ActionBarPrimitive.Reload aria-label={reload} title={reload}
            className={incomplete ? buttonVariants({ size: 'sm', variant: 'ghost' }) : action}>
            <RotateCcw />{incomplete && reload}
          </ActionBarPrimitive.Reload>
        )}
      </ActionBarPrimitive.Root>
    </MessagePrimitive.Root>
  )
}

export function Messages(props: ThreadKeys) {
  return <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col gap-6 px-4 pt-5 pb-7 text-[15px] sm:px-6">
    <ThreadPrimitive.Messages>
      {({ message }) => message.role === 'user' ? <UserMessage /> : <AssistantMessage {...props} />}
    </ThreadPrimitive.Messages>
  </div>
}
