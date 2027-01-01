import { notFound } from 'next/navigation'
import { Alert, AlertDescription, AlertTitle } from '@solipaw/ui/components/alert'
import { getRequestLocale } from '@/i18n/request-locale'
import { legalText } from '@/i18n/legal-translations'
import { getLegalSettings, type LegalDocumentKind } from '@/lib/legal-settings'
import { getLegalDocument } from '../_lib/legal-documents'

export async function LegalDocument({ kind }: { kind: LegalDocumentKind }) {
  const locale = await getRequestLocale()
  const t = legalText(locale)
  const settings = getLegalSettings(kind)
  if (!settings.visible) notFound()
  const document = getLegalDocument(kind, locale)
  return (
    <article aria-labelledby="legal-title" className="space-y-10">
      <header className="space-y-5">
        <h1
          id="legal-title"
          className="font-display text-3xl font-semibold tracking-tight sm:text-4xl"
        >
          {document.title}
        </h1>
        <p className="text-muted-foreground text-sm leading-7">{document.description}</p>
        {!settings.published && (
          <Alert>
            <AlertTitle>{t('草案')}</AlertTitle>
            <AlertDescription>
              {t('本页为待确认草案。运营主体、联系信息和生效日期确认后才会正式发布。')}
            </AlertDescription>
          </Alert>
        )}
        <dl className="border-border grid gap-3 rounded-lg border p-4 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-6">
          <dt className="text-muted-foreground">{t('服务提供者')}</dt>
          <dd className="break-words">{settings.operatorName ?? t('待确认')}</dd>
          <dt className="text-muted-foreground">{t('运营地区')}</dt>
          <dd className="break-words">{settings.operatorRegion ?? t('待确认')}</dd>
          <dt className="text-muted-foreground">{t('联系邮箱')}</dt>
          <dd className="break-words">
            {settings.contactEmail ? (
              <a
                href={`mailto:${settings.contactEmail}`}
                className="text-primary underline underline-offset-4"
              >
                {settings.contactEmail}
              </a>
            ) : (
              t('待确认')
            )}
          </dd>
          <dt className="text-muted-foreground">{t('生效日期')}</dt>
          <dd>
            {settings.published && settings.effectiveDate ? (
              <time dateTime={settings.effectiveDate}>
                {new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
                  new Date(`${settings.effectiveDate}T00:00:00Z`)
                )}
              </time>
            ) : (
              t('待确认')
            )}
          </dd>
        </dl>
      </header>
      {document.sections.map((section, index) => (
        <section
          key={section.id}
          id={section.id}
          aria-labelledby={`${section.id}-title`}
          className="scroll-mt-6 space-y-4"
        >
          <h2 id={`${section.id}-title`} className="text-lg font-semibold tracking-tight">
            {index + 1}. {section.title}
          </h2>
          {section.paragraphs.map((paragraph) => (
            <p
              key={paragraph}
              className="text-muted-foreground text-sm leading-7 break-words sm:text-base sm:leading-8"
            >
              {paragraph}
            </p>
          ))}
          {section.items && (
            <ul className="text-muted-foreground list-disc space-y-2 pl-5 text-sm leading-7 break-words sm:text-base sm:leading-8">
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
          {section.after?.map((paragraph) => (
            <p
              key={paragraph}
              className="text-muted-foreground text-sm leading-7 break-words sm:text-base sm:leading-8"
            >
              {paragraph}
            </p>
          ))}
          {!!section.links?.length && (
            <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
              {section.links.map((link) => (
                <li key={link.href}>
                  <a href={link.href} className="text-primary underline underline-offset-4">
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </article>
  )
}
