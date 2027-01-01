'use client'

import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Button } from '@solipaw/ui/components/button'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { localeCookie, preferredLocale } from '@/i18n/locale'
import './(frontend)/globals.css'
import { BRAND_NAME } from '@/lib/brand'

const subscribe = () => () => {}
const serverLocale = () => 'zh-CN' as const
const serverAdmin = () => false
const copy = {
  'zh-CN': {
    heading: '页面暂时无法显示',
    description: '请重试，或返回控制台继续使用。',
    adminDescription: '请重试，或返回管理后台继续使用。',
    retry: '重试',
    dashboard: '返回控制台',
    admin: '返回管理后台',
  },
  'en-US': {
    heading: 'This page is temporarily unavailable',
    description: 'Try again, or return to the dashboard to continue.',
    adminDescription: 'Try again, or return to administration to continue.',
    retry: 'Retry',
    dashboard: 'Return to dashboard',
    admin: 'Return to administration',
  },
}

function browserLocale() {
  let preference: string | undefined
  try {
    preference = document.cookie
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${localeCookie}=`))
      ?.slice(localeCookie.length + 1)
  } catch {
    // Recovery must also work when the browser denies cookie access.
  }
  return preferredLocale(preference, navigator.languages?.join(',') || navigator.language)
}

function browserAdmin() {
  return /^\/admin(?:\/|$)/.test(window.location.pathname)
}

/** Root recovery owns its document and cannot depend on the providers that just failed. */
export default function GlobalError({
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  const locale = useSyncExternalStore(subscribe, browserLocale, serverLocale)
  const admin = useSyncExternalStore(subscribe, browserAdmin, serverAdmin)
  const text = copy[locale]
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
  }, [])

  return (
    <html lang={locale} className="h-full overflow-hidden">
      <head>
        <title>{`${text.heading} · ${BRAND_NAME}`}</title>
      </head>
      <body className="bg-background text-foreground h-dvh overflow-hidden">
        <ScrollArea className="h-dvh" contentClassName="flex min-h-full">
          <main className="m-auto w-full max-w-6xl p-4 pt-14 sm:p-6 sm:pt-14">
            <section className="mx-auto max-w-lg" aria-labelledby="global-recovery-title">
              <h1
                ref={heading}
                id="global-recovery-title"
                tabIndex={-1}
                className="text-2xl font-semibold tracking-tight outline-none"
              >
                {text.heading}
              </h1>
              <p className="text-muted-foreground mt-3 text-sm leading-6">
                {admin ? text.adminDescription : text.description}
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Button onClick={retry}>{text.retry}</Button>
                <Button
                  variant="outline"
                  nativeButton={false}
                  role="link"
                  render={<a href={admin ? '/admin' : '/dashboard'} />}
                >
                  {admin ? text.admin : text.dashboard}
                </Button>
              </div>
            </section>
          </main>
        </ScrollArea>
      </body>
    </html>
  )
}
