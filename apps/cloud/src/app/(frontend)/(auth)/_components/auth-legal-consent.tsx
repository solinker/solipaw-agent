'use client'

import { Fragment } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@solipaw/ui/components/alert-dialog'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { LegalDocumentLink, useVisibleLegalDocuments } from '@/components/legal-links'
import { useLocale } from '@/i18n/locale-provider'
import type { LegalDocumentKind } from '@/lib/legal-settings'

const AUTH_CONSENT_ORDER: readonly LegalDocumentKind[] = ['terms', 'privacy']

export function useAuthConsentDocuments() {
  const visible = useVisibleLegalDocuments()
  return AUTH_CONSENT_ORDER.filter((kind) => visible.includes(kind))
}

function AuthConsentLinks({ documents }: { documents: readonly LegalDocumentKind[] }) {
  const { t } = useLocale()
  return (
    <>
      {documents.map((kind, index) => (
        <Fragment key={kind}>
          {index > 0 && ` ${t('和')} `}
          <LegalDocumentLink kind={kind} variant="dashed" className="inline-block max-w-full" />
        </Fragment>
      ))}
    </>
  )
}

export function AuthLegalConsentCheckbox({
  checked,
  onCheckedChange,
  disabled = false,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
}) {
  const { t } = useLocale()
  const documents = useAuthConsentDocuments()
  if (!documents.length) return null

  return (
    <div className="-mt-1 flex w-full min-w-0 items-start justify-start gap-2 text-xs leading-5">
      <Checkbox
        id="auth-legal-consent"
        checked={checked}
        onCheckedChange={(value) => onCheckedChange(value === true)}
        disabled={disabled}
        className="border-muted-foreground/45 bg-background mt-0.5"
      />
      <label
        htmlFor="auth-legal-consent"
        className="text-muted-foreground min-w-0 flex-1 cursor-pointer text-left leading-5 text-balance wrap-anywhere select-none"
      >
        {t('已阅读并同意')}{' '}
        <AuthConsentLinks documents={documents} />
      </label>
    </div>
  )
}

export function AuthLegalConsentDialog({
  open,
  mode,
  onOpenChange,
  onAgree,
}: {
  open: boolean
  mode: 'login' | 'register'
  onOpenChange: (open: boolean) => void
  onAgree: () => void
}) {
  const { t } = useLocale()
  const documents = useAuthConsentDocuments()
  if (!documents.length) return null

  const title =
    documents.length > 1
      ? t('服务协议与隐私政策')
      : documents[0] === 'terms'
        ? t('用户服务协议')
        : t('隐私政策')

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="leading-6">
            {t('请先阅读并同意')}{' '}
            <AuthConsentLinks documents={documents} />
            {t(
              mode === 'register'
                ? '，同意后将自动勾选并继续注册。'
                : '，同意后将自动勾选并继续登录。'
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('暂不同意')}</AlertDialogCancel>
          <AlertDialogAction onClick={onAgree}>
            {t(mode === 'register' ? '同意并注册' : '同意并登录')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
