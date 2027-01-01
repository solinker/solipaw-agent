'use client'

import { useEffect, useRef } from 'react'
import { Button } from '@solipaw/ui/components/button'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { useLocale } from '@/i18n/locale-provider'

type ErrorRecoveryProps = { kind: 'error'; retry: () => void } | { kind: 'not-found' }

/** Recovery stays inside the application, even when the current route cannot render. */
export function ErrorRecovery(props: ErrorRecoveryProps) {
  const { t } = useLocale()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
  }, [])

  return (
    <div className="bg-background text-foreground flex h-svh min-h-0 flex-col overflow-hidden">
      <ScrollArea className="flex-1" contentClassName="flex">
        <main className="m-auto w-full max-w-6xl p-4 sm:p-6">
          <section className="mx-auto max-w-lg py-8" aria-labelledby="recovery-title">
            <h1
              ref={heading}
              id="recovery-title"
              tabIndex={-1}
              className="text-2xl font-semibold tracking-tight outline-none"
            >
              {props.kind === 'error' ? t('页面暂时无法显示') : t('找不到此页面')}
            </h1>
            <p className="text-muted-foreground mt-3 text-sm leading-6">
              {props.kind === 'error'
                ? t('请重试，或返回控制台继续使用。')
                : t('此页面不存在或已移动，请返回控制台继续使用。')}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              {props.kind === 'error' && <Button onClick={props.retry}>{t('重试')}</Button>}
              <Button
                variant={props.kind === 'error' ? 'outline' : 'default'}
                nativeButton={false}
                role="link"
                render={<a href="/dashboard" />}
              >
                {t('返回控制台')}
              </Button>
            </div>
          </section>
        </main>
      </ScrollArea>
    </div>
  )
}
