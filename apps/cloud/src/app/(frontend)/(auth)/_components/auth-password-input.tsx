'use client'

import { useState, type ComponentProps, type FocusEvent, type KeyboardEvent } from 'react'
import { ArrowBigUpDashIcon, EyeIcon, EyeOffIcon, LockKeyholeIcon } from 'lucide-react'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@solipaw/ui/components/input-group'
import { useLocale } from '@/i18n/locale-provider'
import { cn } from '@solipaw/ui/lib/utils'

export function AuthPasswordInput({
  label,
  disabled,
  className,
  onKeyDown,
  onKeyUp,
  onBlur,
  ...props
}: Omit<ComponentProps<'input'>, 'type'> & { label: string }) {
  const { t } = useLocale()
  const [visible, setVisible] = useState(false)
  const [capsLock, setCapsLock] = useState(false)

  const syncCapsLock = (event: KeyboardEvent<HTMLInputElement>) => {
    if (typeof event.getModifierState === 'function') {
      setCapsLock(event.getModifierState('CapsLock'))
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    syncCapsLock(event)
    onKeyDown?.(event)
  }

  const handleKeyUp = (event: KeyboardEvent<HTMLInputElement>) => {
    syncCapsLock(event)
    onKeyUp?.(event)
  }

  const handleBlur = (event: FocusEvent<HTMLInputElement>) => {
    setCapsLock(false)
    onBlur?.(event)
  }

  return (
    <InputGroup className="h-11 bg-white has-[[data-slot=input-group-control]:focus-visible]:ring-ring/15 dark:bg-input-background">
      <InputGroupAddon className="pl-3.5">
        <LockKeyholeIcon aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        {...props}
        className={cn('h-full', className)}
        disabled={disabled}
        type={visible ? 'text' : 'password'}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onBlur={handleBlur}
      />
      <InputGroupAddon align="inline-end" className="gap-1 pr-0.5">
        {capsLock && (
          <span
            role="status"
            aria-label={t('已开启大写锁定')}
            title={t('已开启大写锁定')}
            className="text-warning flex size-7 items-center justify-center rounded-md"
          >
            <ArrowBigUpDashIcon aria-hidden="true" className="size-4" />
          </span>
        )}
        <InputGroupButton
          size="icon-sm"
          className="text-muted-foreground hover:text-foreground size-10 rounded-md"
          disabled={disabled}
          aria-label={t(visible ? '隐藏{field}' : '显示{field}', { field: label })}
          aria-controls={props.id}
          aria-pressed={visible}
          onClick={() => setVisible((current) => !current)}
        >
          {visible ? <EyeOffIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}
