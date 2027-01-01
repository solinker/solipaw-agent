'use client'

import { useState, type Ref } from 'react'
import { CircleAlertIcon, CircleCheckIcon, CircleIcon } from 'lucide-react'
import { Field, FieldDescription, FieldLabel } from '@solipaw/ui/components/field'
import { useLocale } from '@/i18n/locale-provider'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@/lib/password-policy'
import { AuthPasswordInput } from './auth-password-input'

/**
 * 设置密码的两栏（注册与重设密码共用）：
 * - 密码栏拆分为 3 条实时小清单，逐项变绿；一旦输入非 ASCII 字符立即标红并通过 aria-invalid 与 sr-only 说明提示。
 * - 确认密码栏在失焦（或确认密码长度 ≥ 密码长度且不匹配）时标红并通过 aria-invalid 与 sr-only 说明提示，一致时提示绿色确认。
 * - 输入过程中不在本组件弹 toast；提交校验错误由表单统一以 toast 提示，避免重复。
 */
export function NewPasswordFields({
  label,
  password,
  confirmPassword,
  onPasswordChange,
  onConfirmPasswordChange,
  passwordError,
  confirmationError,
  passwordRef,
  confirmationRef,
  disabled,
  autoFocus,
}: {
  label: string
  password: string
  confirmPassword: string
  onPasswordChange: (value: string) => void
  onConfirmPasswordChange: (value: string) => void
  passwordError?: string
  confirmationError: string
  passwordRef?: Ref<HTMLInputElement>
  confirmationRef?: Ref<HTMLInputElement>
  disabled: boolean
  autoFocus?: boolean
}) {
  const { t } = useLocale()
  const [confirmTouched, setConfirmTouched] = useState(false)

  const hasIllegalChars = /[^\x20-\x7E]/.test(password)
  const rules = [
    {
      key: 'length',
      label: '8–128 位字符',
      met: password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH,
      invalid: false,
    },
    {
      key: 'letter',
      label: '包含英文字母',
      met: /[A-Za-z]/.test(password),
      invalid: false,
    },
    {
      key: 'charset',
      label: '仅限英文、数字、符号与空格',
      met: password.length > 0 && !hasIllegalChars,
      invalid: hasIllegalChars,
    },
  ]

  const inlinePasswordError =
    passwordError || (hasIllegalChars ? '密码仅支持英文字母、数字、英文符号和空格' : '')
  const matches = confirmPassword.length > 0 && confirmPassword === password
  const liveMismatch =
    confirmPassword.length > 0 &&
    confirmPassword !== password &&
    (confirmTouched || (password.length > 0 && confirmPassword.length >= password.length))
  const displayConfirmationError =
    confirmationError || (liveMismatch ? '两次输入的密码不一致。' : '')

  return (
    <>
      <Field data-invalid={Boolean(inlinePasswordError)}>
        <FieldLabel htmlFor="auth-password">{t(label)}</FieldLabel>
        <AuthPasswordInput
          label={t(label)}
          ref={passwordRef}
          id="auth-password"
          name="password"
          autoComplete="new-password"
          autoFocus={autoFocus}
          aria-invalid={Boolean(inlinePasswordError)}
          aria-describedby={inlinePasswordError ? 'auth-password-error auth-password-hint' : 'auth-password-hint'}
          value={password}
          onChange={(event) => onPasswordChange(event.target.value)}
          disabled={disabled}
          required
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
        />
        {inlinePasswordError && (
          <span id="auth-password-error" className="sr-only">
            {t(inlinePasswordError)}
          </span>
        )}
        <ul
          id="auth-password-hint"
          aria-label={t('密码要求')}
          className="mt-1 space-y-1 text-xs leading-5"
        >
          {rules.map((rule) => (
            <li
              key={rule.key}
              className={`flex items-center gap-1.5 transition-colors ${
                rule.invalid
                  ? 'text-destructive'
                  : rule.met
                    ? 'text-success'
                    : 'text-muted-foreground'
              }`}
            >
              {rule.invalid ? (
                <CircleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
              ) : rule.met ? (
                <CircleCheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
              ) : (
                <CircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
              )}
              <span>{t(rule.label)}</span>
            </li>
          ))}
        </ul>
      </Field>
      <Field data-invalid={Boolean(displayConfirmationError)}>
        <FieldLabel htmlFor="auth-confirm-password">{t('确认密码')}</FieldLabel>
        <AuthPasswordInput
          label={t('确认密码')}
          ref={confirmationRef}
          id="auth-confirm-password"
          name="confirmPassword"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(event) => {
            onConfirmPasswordChange(event.target.value)
            if (!event.target.value) setConfirmTouched(false)
          }}
          onBlur={() => {
            if (confirmPassword.length > 0) setConfirmTouched(true)
          }}
          disabled={disabled}
          required
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
          aria-invalid={Boolean(displayConfirmationError)}
          aria-describedby={
            displayConfirmationError ? 'confirmation-error' : matches ? 'confirmation-match' : undefined
          }
        />
        {displayConfirmationError ? (
          <span id="confirmation-error" className="sr-only">
            {t(displayConfirmationError)}
          </span>
        ) : matches && (
          <FieldDescription id="confirmation-match" className="text-success flex items-center gap-1.5 text-xs leading-5">
            <CircleCheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
            {t('两次输入的密码一致')}
          </FieldDescription>
        )}
      </Field>
    </>
  )
}
