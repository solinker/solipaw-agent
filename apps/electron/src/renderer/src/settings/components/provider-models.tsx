import { CapabilityIcons } from '@/chat/model-capabilities'
import type { AiModel } from '@solipaw/contracts/ai-catalog'
import { useState } from 'react'
import { Check, Plus, Search } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'

export function ProviderModels({ choices, metadata, fetched, models, saved = [], defaultId, onToggle, onDefault, input, onInput }: {
  choices: readonly string[]
  metadata?: AiModel[]
  fetched: boolean
  saved?: string[]
  models: string[]
  defaultId: string
  onToggle: (id: string) => void
  onDefault: (id: string) => void
  input: string
  onInput: (value: string) => void
}) {
  const { t } = useLocale()
  const [filter, setFilter] = useState('')
  const pending = input.trim()
  const canAdd = !!pending && !models.includes(pending)
  // Keep the order stable while selecting. Retain saved and manual IDs even if /models omits them.
  const available = new Set(choices)
  const extras = [...new Set([...saved, ...models])].filter(id => !available.has(id))
  const ids = [...extras, ...available]
  const searchable = fetched || ids.length > 6
  const details = new Map(metadata?.map(model => [model.id, model]))
  const visible = searchable ? ids.filter(id => [id, details.get(id)?.name].some(
    text => text?.toLowerCase().includes(filter.trim().toLowerCase()))) : ids
  const selected = new Set(models)
  function add() {
    if (canAdd) {
      setFilter('')
      onToggle(pending)
    }
  }

  return (
    <>
      {ids.length > 0 && (
        <div className="rounded-lg border p-1" role="group" aria-label={t('可用模型')}>
          {searchable && (
            <div className="relative mb-1">
              <Search aria-hidden className="text-muted-foreground absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
              <Input type="search" aria-label={t('搜索模型')} placeholder={t('搜索模型')} className="pl-7"
                value={filter} onChange={event => setFilter(event.target.value)} />
            </div>
          )}
          <div className="max-h-44 overflow-y-auto">
            {visible.map(id => {
              const checked = selected.has(id)
              const model = details.get(id)
              const label = model && model.name !== id ? model.name + ' · ' + id : id
              return (
                <div key={id} className="hover:bg-muted flex items-center rounded-md">
                  <Button size="sm" variant="ghost" className="h-8 min-w-0 flex-1 justify-start gap-2 hover:bg-transparent dark:hover:bg-transparent"
                    aria-pressed={checked} onClick={() => onToggle(id)}>
                    <span aria-hidden className={cn('border-input grid size-4 shrink-0 place-items-center rounded border',
                      checked && 'border-primary bg-primary text-primary-foreground')}>
                      {checked && <Check className="size-3" strokeWidth={3} />}
                    </span>
                    <span className="truncate" title={label}>{label}</span>
                  </Button>
                  <CapabilityIcons model={model} />
                  {model?.deprecated && <span className="text-warning px-1 text-xs">{t('已弃用')}</span>}
                  {fetched && !available.has(id) && <span className="text-muted-foreground px-1 text-xs">{t('列表外')}</span>}
                  {defaultId === id ? (
                    <span className="text-muted-foreground px-2 text-xs">{t('默认')}</span>
                  ) : checked && (
                    <Button variant="ghost" size="xs" className="text-muted-foreground"
                      aria-label={t('将 {model} 设为默认模型', { model: id })} onClick={() => onDefault(id)}>
                      {t('设为默认')}
                    </Button>
                  )}
                </div>
              )
            })}
            {!visible.length && <p className="text-muted-foreground p-2 text-xs">{t('没有匹配的模型')}</p>}
          </div>
        </div>
      )}
      <div className="flex gap-2">
        <Input id="provider-model-id" aria-label={t('模型 ID')} value={input} maxLength={256} spellCheck={false} autoComplete="off"
          placeholder={t('手动输入模型 ID，按回车添加')}
          onChange={event => onInput(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              add()
            }
          }} />
        <Button size="icon" aria-label={t('添加模型')} variant="outline" disabled={!canAdd} onClick={add}>
          <Plus aria-hidden />
        </Button>
      </div>
    </>
  )
}
