import { useId, useState } from 'react'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@solipaw/ui/components/popover'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@solipaw/ui/components/command'
import { useLocale } from '@/i18n/locale-provider'

/**
 * 一项预设：`description` 是第二行，`keywords` 只参与搜索。
 * 给了 `group` 时按出现顺序分组，组名是待翻译的原文。
 */
export type PresetOption = {
  value: string
  label: string
  description?: string
  keywords?: string
  group?: string
}

export function FingerprintPresetPicker({
  id,
  label,
  value,
  options,
  disabled,
  onChange,
  compact = false,
  placeholder = '自定义',
}: {
  id?: string
  label: string
  value: string
  options: readonly PresetOption[]
  disabled: boolean
  onChange: (value: string) => void
  compact?: boolean
  placeholder?: string
}) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const listId = useId()
  const groups = [...new Set(options.map((item) => item.group))]
  const item = (option: PresetOption) => (
    <CommandItem
      key={option.value}
      value={`${option.value} ${option.label} ${t(option.label)} ${option.description ?? ''} ${option.keywords ?? ''}`}
      onSelect={() => {
        onChange(option.value)
        setOpen(false)
      }}
    >
      <div className="min-w-0 flex-1">
        <div className="break-words">{t(option.label)}</div>
        {option.description && (
          <div className="text-muted-foreground text-xs break-all">{option.description}</div>
        )}
      </div>
      {value === option.value && <CheckIcon className="size-4 shrink-0" />}
    </CommandItem>
  )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            size={compact ? 'icon' : 'default'}
            disabled={disabled}
            role="combobox"
            aria-label={label}
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            className={compact ? 'shrink-0' : 'w-full min-w-0 justify-between'}
          />
        }
      >
        {!compact && (
          <span className="truncate">
            {t(options.find((item) => item.value === value)?.label ?? placeholder)}
          </span>
        )}
        <ChevronDownIcon className="size-4 shrink-0" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)] p-0">
        <PopoverTitle className="sr-only">{label}</PopoverTitle>
        <Command>
          <CommandInput aria-label={t('搜索预设')} placeholder={t('搜索预设')} />
          <CommandList id={listId}>
            <CommandEmpty>{t('没有匹配的预设')}</CommandEmpty>
            {groups.map((group) =>
              group === undefined ? (
                options.filter((option) => option.group === undefined).map(item)
              ) : (
                <CommandGroup key={group} heading={t(group)}>
                  {options.filter((option) => option.group === group).map(item)}
                </CommandGroup>
              )
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
