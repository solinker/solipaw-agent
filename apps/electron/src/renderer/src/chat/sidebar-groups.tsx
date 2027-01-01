import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, Ellipsis, FolderClosed, FolderOpen, Plus, SquarePen } from 'lucide-react'
import type { ChatGroup, ChatSummary } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@solipaw/ui/components/collapsible'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@solipaw/ui/components/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@solipaw/ui/components/dropdown-menu'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@solipaw/ui/components/select'
import {
  SidebarGroup, SidebarGroupAction, SidebarGroupContent, SidebarGroupLabel, SidebarMenu,
  SidebarMenuAction, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@solipaw/ui/components/sidebar'
import { useLocale } from '@/i18n/locale-provider'
import { useChats } from './provider'

type Action =
  | { kind: 'createGroup' }
  | { kind: 'renameGroup' | 'deleteGroup'; target: ChatGroup }
  | { kind: 'renameDraft' | 'deleteDraft' | 'moveDraft'; target: ChatSummary }
const titles = {
  createGroup: '新建分组', renameGroup: '重命名分组', deleteGroup: '删除分组',
  renameDraft: '重命名对话', deleteDraft: '删除对话', moveDraft: '移动到分组',
}

function Actions({ target, open }: { target: ChatGroup | ChatSummary; open: (item: Action) => void }) {
  const { t } = useLocale()
  const group = 'name' in target
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t('“{name}”的操作', { name: group ? target.name : target.title })}
        className="hover:bg-sidebar-accent text-sidebar-foreground absolute inset-y-0 right-1 my-auto flex size-5 items-center justify-center rounded-md focus-visible:opacity-100 data-popup-open:opacity-100 md:opacity-0 md:group-hover/entry:opacity-100 md:group-focus-within/entry:opacity-100"
      >
        <Ellipsis className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-36">
        {group ? <>
          <DropdownMenuItem onClick={() => open({ kind: 'renameGroup', target })}>{t('重命名分组')}</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => open({ kind: 'deleteGroup', target })}>{t('删除分组')}</DropdownMenuItem>
        </> : <>
          <DropdownMenuItem onClick={() => open({ kind: 'renameDraft', target })}>{t('重命名对话')}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => open({ kind: 'moveDraft', target })}>{t('移动到分组')}</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => open({ kind: 'deleteDraft', target })}>{t('删除对话')}</DropdownMenuItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function EditDialog({ action, onClose, onChanged }: {
  action: Action
  onClose: () => void
  onChanged: () => void
}) {
  const { t } = useLocale()
  const { change, groups, busy } = useChats()
  const { kind } = action
  const target = 'target' in action ? action.target : null
  const [name, setName] = useState(!target ? '' : 'name' in target ? target.name : target.title)
  const [groupId, setGroupId] = useState(kind === 'moveDraft' ? action.target.groupId : null)
  const removing = kind === 'deleteDraft' || kind === 'deleteGroup'
  const moving = kind === 'moveDraft'
  const naming = !removing && !moving
  const label = kind === 'renameDraft' ? '对话标题' : '分组名称'
  const field = kind === 'renameDraft' ? 'chat-title' : 'chat-group-name'
  const description = kind === 'deleteGroup' ? '删除“{name}”后，对话将移至未分组。'
    : kind === 'deleteDraft' ? '确认从本机删除“{name}”？此操作无法撤销。'
      : kind === 'renameDraft' ? '对话标题' : '为分组命名，用来整理对话。'

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || (naming && !name.trim())) return
    const saved = kind === 'createGroup' ? await change({ action: kind, name })
      : kind === 'moveDraft' ? await change({ action: kind, id: action.target.id, groupId })
        : kind === 'deleteDraft' || kind === 'deleteGroup' ? await change({ action: kind, id: action.target.id })
          : await change({ action: kind, id: action.target.id, name })
    if (saved) onChanged()
  }
  return (
    <Dialog open onOpenChange={value => { if (!value && !busy) onClose() }}>
      <DialogContent>
        <DialogTitle>{t(titles[kind])}</DialogTitle>
        <DialogDescription>{t(description, { name })}</DialogDescription>
        <form className="grid gap-4" onSubmit={submit}>
          {naming && <div className="grid gap-2">
            <Label htmlFor={field}>{t(label)}</Label>
            <Input id={field} value={name} onChange={event => setName(event.target.value)} maxLength={100} required />
          </div>}
          {moving && (
            <Select<string> value={groupId ?? ''} onValueChange={value => setGroupId(value || null)}>
              <SelectTrigger aria-label={t('对话分组')} className="w-full">
                <span className="truncate">{groups.find(group => group.id === groupId)?.name ?? t('未分组')}</span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="">{t('未分组')}</SelectItem>
                {groups.map(group => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('取消')}</Button>
            <Button type="submit" variant={removing ? 'destructive' : 'default'} disabled={busy || (naming && !name.trim())}>
              {t(removing ? '删除' : kind === 'createGroup' ? '创建' : '保存')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ChatSidebarGroups({ pathname, activeGroup, onNavigate }: {
  pathname: string
  activeGroup: string | null
  onNavigate: () => void
}) {
  const { t } = useLocale()
  const { groups, drafts, scope, error, refresh } = useChats()
  const navigate = useNavigate()
  const [groupsOpen, setGroupsOpen] = useState(true)
  const [action, setAction] = useState<Action | null>(null)
  const byGroup = new Map<string | null, ChatSummary[]>()
  for (const draft of drafts) {
    const list = byGroup.get(draft.groupId) ?? []
    list.push(draft)
    byGroup.set(draft.groupId, list)
  }
  const rows: { id: string | null; name: string }[] = [...groups]
  if (byGroup.has(null)) rows.push({ id: null, name: t('未分组') })
  return (
    <>
      <Collapsible open={groupsOpen} onOpenChange={setGroupsOpen}>
        <SidebarGroup className="py-1">
          <SidebarGroupLabel
            render={<CollapsibleTrigger />}
            className="group/group-label w-full pr-8 hover:text-sidebar-foreground focus-visible:text-sidebar-foreground [&>svg]:size-3"
          >
            {t('分组')}
            <ChevronRight aria-hidden="true" className="ml-1 transition-transform group-aria-expanded/group-label:rotate-90" />
          </SidebarGroupLabel>
          <SidebarGroupAction type="button" aria-label={t('新建分组')} title={t('新建分组')} className="top-2.5"
            disabled={!scope} onClick={() => setAction({ kind: 'createGroup' })}>
            <Plus aria-hidden="true" />
          </SidebarGroupAction>
          <CollapsibleContent keepMounted>
            <SidebarGroupContent>
              {error && <Button variant="ghost" size="sm" title={t(error)} onClick={refresh}>{t('重新加载')}</Button>}
              <SidebarMenu aria-label={t('分组列表')} className="gap-0.5">
                {rows.map(({ id, name }) => (
                  <SidebarMenuItem key={id ?? 'ungrouped'}>
                    <Collapsible defaultOpen>
                      <div className="group/entry relative">
                        <SidebarMenuButton render={<CollapsibleTrigger />} isActive={!!id && activeGroup === id}
                          className="group/group-row pr-14 font-medium" title={name}>
                          <FolderClosed aria-hidden="true" className="group-aria-expanded/group-row:hidden" />
                          <FolderOpen aria-hidden="true" className="hidden group-aria-expanded/group-row:block" />
                          <span>{name}</span>
                        </SidebarMenuButton>
                        <SidebarMenuAction
                          className={id ? 'right-7' : undefined}
                          render={<Link to={id ? '/chat?group=' + encodeURIComponent(id) : '/chat'} onClick={onNavigate} />}
                          aria-label={t('在“{name}”中新建对话', { name })}
                          aria-current={id && activeGroup === id ? 'page' : undefined}
                          title={t('新建对话')} showOnHover>
                          <SquarePen aria-hidden="true" className="size-3.5" />
                        </SidebarMenuAction>
                        {id && <Actions target={{ id, name }} open={setAction} />}
                      </div>
                      <CollapsibleContent>
                        <SidebarMenuSub aria-label={t('“{name}”的对话列表', { name })} className="mr-0 ml-3.5 gap-0.5 pr-0 pl-1">
                          {byGroup.get(id)?.map(draft => {
                            const href = '/chat/' + draft.id
                            return (
                              <SidebarMenuSubItem key={draft.id} className="group/entry">
                                <SidebarMenuSubButton
                                  isActive={pathname === href} aria-current={pathname === href ? 'page' : undefined}
                                  className="pr-7" render={<Link to={href} onClick={onNavigate} />} title={draft.title}>
                                  <span>{draft.title}</span>
                                </SidebarMenuSubButton>
                                <Actions target={draft} open={setAction} />
                              </SidebarMenuSubItem>
                            )
                          })}
                          {!byGroup.has(id) && <li className="text-muted-foreground px-2 py-1.5 text-xs">{t('暂无对话')}</li>}
                        </SidebarMenuSub>
                      </CollapsibleContent>
                    </Collapsible>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </CollapsibleContent>
        </SidebarGroup>
      </Collapsible>
      {action && <EditDialog action={action} onClose={() => setAction(null)} onChanged={() => {
        if (action.kind === 'createGroup') setGroupsOpen(true)
        if ((action.kind === 'deleteGroup' && action.target.id === activeGroup)
          || (action.kind === 'deleteDraft' && pathname === '/chat/' + action.target.id)) {
          navigate('/chat', { replace: true })
        }
        setAction(null)
      }} />}
    </>
  )
}
