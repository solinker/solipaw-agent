import { BotMessageSquare, Settings2 } from 'lucide-react'
import type { ModelCatalog, ModelSelection } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger } from '@solipaw/ui/components/select'
import { CapabilityIcons, type ModelCapabilities } from './model-capabilities'
import { useLocale } from '@/i18n/locale-provider'

export function ModelPicker({ catalog, capabilities, selection, onSelect, onSettings, disabled }: {
  catalog: ModelCatalog
  capabilities: ModelCapabilities
  selection: ModelSelection | null
  onSelect(choice: ModelSelection): void
  onSettings(): void
  disabled: boolean
}) {
  const { t } = useLocale()
  const provider = catalog.providers.find(item => item.id === selection?.providerId)
  return <>
    {catalog.providers.length > 0 && (
      <Select<string> disabled={disabled} value={selection ? selection.providerId + '/' + selection.modelId : null}
        onValueChange={value => {
          if (!value) return
          const separator = value.indexOf('/')
          onSelect({ providerId: value.slice(0, separator), modelId: value.slice(separator + 1) })
        }}>
        <SelectTrigger size="sm" aria-label={t('选择模型')} title={provider && selection ? provider.name + ' · ' + selection.modelId : undefined}
          className="text-muted-foreground hover:bg-muted min-w-0 border-transparent px-1.5 text-xs dark:bg-transparent">
          <BotMessageSquare className="size-3.5" />
          <span className="max-w-48 truncate">{selection?.modelId ?? t('选择模型')}</span>
        </SelectTrigger>
        <SelectContent className="w-80 max-w-[calc(100vw-2rem)]" side="top" align="end" alignItemWithTrigger={false}>
          {catalog.providers.map(item => (
            <SelectGroup key={item.id}>
              <SelectLabel className="truncate">{item.name}</SelectLabel>
              {item.models.map(model => {
                const info = capabilities.find(entry => entry.providerId === item.id)?.models.find(entry => entry.id === model)
                return <SelectItem key={model} value={item.id + '/' + model} className="**:min-w-0">
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="truncate" title={model}>{info?.name ?? model}</span>
                    <CapabilityIcons model={info} />
                  </span>
                </SelectItem>
              })}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    )}
    <Button type="button" variant="ghost" size={catalog.providers.length ? 'icon-sm' : 'sm'}
      aria-label={t('配置模型')} title={t('配置模型')} onClick={onSettings} disabled={disabled}
      className="text-muted-foreground text-xs">
      <Settings2 />{!catalog.providers.length && t('配置模型')}
    </Button>
  </>
}
