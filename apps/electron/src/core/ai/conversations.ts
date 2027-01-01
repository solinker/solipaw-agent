import { randomUUID } from 'node:crypto'
import {
  browserPluginId, chatDraftSchema, type ChatCommand, type ChatDraft, type ChatGroup, type ChatHistory, type ChatIndex,
  type ChatMessage, type ChatSend, type ChatSummary,
} from '@solipaw/api/desktop'
import type { LocalDatabase } from '../storage/db/database'
import type { KeyValueRepository } from '../storage/repositories'

// Upgrade the JSON payload once in place. No schema rebuild or change to user text and drafts.
export function migrateChatPluginIds(db: LocalDatabase, values: KeyValueRepository) {
  const marker = 'chatPluginIdsImported'
  if (values.get(marker)) return
  values.transaction(() => {
    db.$client.prepare(`
      UPDATE key_values
      SET value = json_set(json_remove(value, '$.browserAgent'), '$.pluginIds', json_array(?))
      WHERE key GLOB 'chat:*:messages:*' AND json_valid(value)
        AND json_extract(value, '$.role') = 'assistant' AND json_type(value, '$.browserAgent') = 'true'
    `).run(browserPluginId)
    values.set(marker, true)
  })
}

const titleOf = (text: string) => Array.from(text.replace(/\s+/g, ' ')).slice(0, 36).join('').trim()

// A dispatched operation may already have changed the website when its verification was lost.
export function markInterrupted(reply: ChatMessage) {
  if (reply.collection?.status === 'running')
    reply.collection = { ...reply.collection, status: 'partial', reason: 'interrupted' }
  const checkpoint = reply.browserCheckpoint
  if (checkpoint?.outcome !== 'pending') return
  checkpoint.outcome = 'uncertain'
  checkpoint.uncertain++
}

function summaryOf(draft: ChatDraft, groupId: string | null): ChatSummary {
  const { id, title, updatedAt, profileId, browserTarget } = draft
  return { id, title, updatedAt, groupId, profileId, ...(browserTarget && { browserTarget }) }
}

/**
 * 草稿和每条消息都独立存储。删除分组后保留其中的对话，读取时将失效引用视为未分组。
 * 服务器不参与保存或恢复草稿。scope 由 Core 决定，页面只能传回上次读取的版本用于检查。
 */
export class LocalChats {
  private readonly groupPrefix: string
  private readonly draftPrefix: string

  constructor(private readonly store: KeyValueRepository, readonly scope: string) {
    this.groupPrefix = 'chat:' + this.scope + ':group:'
    this.draftPrefix = 'chat:' + this.scope + ':draft:'
  }

  private group(id: string) {
    return this.store.get<ChatGroup>(this.groupPrefix + id)
  }

  get(id: string): ChatDraft | null {
    const value = this.store.get<ChatDraft>(this.draftPrefix + id)
    if (!value) return null
    const groupId = value.groupId && this.group(value.groupId) ? value.groupId : null
    return { ...summaryOf(value, groupId), message: value.message }
  }

  list(): ChatIndex {
    const groups = this.store.entries<ChatGroup>(this.groupPrefix).map(({ value }) => value)
    const ids = new Set(groups.map(({ id }) => id))
    const drafts = this.store.entries<ChatDraft>(this.draftPrefix)
      .map(({ value }) => summaryOf(value, value.groupId && ids.has(value.groupId) ? value.groupId : null))
      .sort((a, b) => b.updatedAt - a.updatedAt)
    return { scope: this.scope, groups, drafts }
  }

  /** A local attachment can start an empty conversation without inventing a question or a reply. */
  createDraft(fields: Pick<ChatDraft, 'message' | 'groupId' | 'profileId' | 'browserTarget'>, title: string) {
    if (fields.groupId && !this.group(fields.groupId)) throw new Error('分组不存在或已删除。')
    const id = randomUUID()
    const draft = chatDraftSchema.parse({
      ...fields, id, title: titleOf(fields.message.trim()) || title, updatedAt: Date.now(),
    })
    this.store.set(this.draftPrefix + id, draft)
    return id
  }

  change(command: ChatCommand) {
    const id = command.action === 'createGroup' ? randomUUID() : command.id ?? randomUUID()
    if ('groupId' in command && command.groupId && !this.group(command.groupId))
      throw new Error('分组不存在或已删除。')

    switch (command.action) {
      case 'createGroup':
      case 'renameGroup': {
        if (command.action === 'renameGroup' && !this.group(id)) throw new Error('分组不存在或已删除。')
        const others = this.store.entries<ChatGroup>(this.groupPrefix)
        if (others.some(({ value }) => value.id !== id && value.name === command.name))
          throw new Error('分组名称已存在。')
        this.store.set(this.groupPrefix + id, { id, name: command.name })
        break
      }
      case 'deleteGroup':
        this.store.remove(this.groupPrefix + id)
        break
      case 'deleteDraft':
        this.store.transaction(() => {
          this.store.removePrefix(this.messagePrefix(id))
          this.store.remove(this.draftPrefix + id)
        })
        break
      case 'saveDraft': {
        const original = command.id ? this.get(id) : null
        if (command.id && !original) throw new Error('对话不存在或已删除。')
        const title = original?.title ?? titleOf(command.message)
        const draft = chatDraftSchema.parse({
          id, title, updatedAt: Date.now(), message: command.message, groupId: command.groupId,
          profileId: command.profileId,
          ...(command.browserTarget && { browserTarget: command.browserTarget }),
        })
        this.store.set(this.draftPrefix + id, draft)
        break
      }
      case 'renameDraft':
      case 'moveDraft': {
        const draft = this.get(id)
        if (!draft) throw new Error('对话不存在或已删除。')
        if (command.action === 'renameDraft') draft.title = command.name
        else draft.groupId = command.groupId
        this.store.set(this.draftPrefix + id, draft)
      }
    }
    return { id, index: this.list() }
  }

  private messagePrefix(id: string) {
    return 'chat:' + this.scope + ':messages:' + id + ':'
  }

  private messages(id: string) {
    return this.store.entries<ChatMessage>(this.messagePrefix(id))
      .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
      .map(row => row.value)
  }

  history(id: string, live?: ChatMessage): ChatHistory {
    if (!this.get(id)) throw new Error('对话不存在或已删除。')
    const messages = this.messages(id)
    const last = messages.at(-1)
    // On a Core restart the last checkpoint is partial. Never automatically resend a billed request.
    if (last?.status === 'streaming') {
      if (live?.id === last.id) Object.assign(last, live)
      else {
        last.status = 'stopped'
        markInterrupted(last)
      }
    }
    return { messages, selection: last?.selection ?? null }
  }

  /** Commit the composer and both sides of the new turn before sending anything to the provider. */
  begin(input: ChatSend) {
    return this.store.transaction(() => {
      const id = input.id ?? randomUUID()
      const original = input.id ? this.get(id) : null
      if (input.id && !original) throw new Error('对话不存在或已删除。')
      if (input.groupId && !this.group(input.groupId)) throw new Error('分组不存在或已删除。')
      const messages = original ? this.history(id).messages : []
      const at = Date.now()
      const key = (position: number) => this.messagePrefix(id) + String(position).padStart(12, '0')
      if (input.retry) {
        if (messages.at(-1)?.pluginIds?.length) throw new Error('请发送新指令，插件操作不能自动重放。')
        if (messages.at(-1)?.role !== 'assistant' || messages.at(-2)?.role !== 'user')
          throw new Error('没有可以重新生成的回复。')
        messages.pop()
      } else {
        const question: ChatMessage = {
          id: randomUUID(), role: 'user', text: input.message!, status: 'complete', createdAt: at,
        }
        this.store.set(key(messages.length), question)
        messages.push(question)
      }
      this.store.set(this.draftPrefix + id, chatDraftSchema.parse({
        id, title: original?.title ?? titleOf(input.message!), updatedAt: at,
        message: input.retry && original ? original.message : '', groupId: input.groupId,
        ...(input.browserTarget && { browserTarget: input.browserTarget }),
        profileId: input.profileId,
      }))
      const reply: ChatMessage = {
        id: randomUUID(), role: 'assistant', text: '', status: 'streaming', createdAt: at, selection: input.selection,
      }
      const replyKey = key(messages.length)
      const checkpoint = () => this.store.set(replyKey, reply)
      checkpoint()
      return { id, messages, reply, checkpoint }
    })
  }
}
