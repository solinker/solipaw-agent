'use client'

import { Fingerprint, Network, Puzzle } from 'lucide-react'
import { useLocale } from '@/i18n/locale-provider'

export function AuthBrandShowcase() {
  const { t } = useLocale()
  return (
    <div className="bg-surface-dark text-on-dark relative hidden flex-col justify-center gap-6 overflow-hidden rounded-3xl border border-white/8 p-8 shadow-lg lg:flex xl:p-10">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,color-mix(in_srgb,var(--brand)_18%,transparent),transparent_70%)]" />
      <ul className="flex gap-3">
        {[Fingerprint, Network, Puzzle].map((Icon, index) => (
          <li key={index} className="text-brand flex size-11 items-center justify-center rounded-xl bg-white/6 ring-1 ring-white/10">
            <Icon aria-hidden="true" className="size-5" />
          </li>
        ))}
      </ul>
      <div className="relative space-y-3">
        <h2 className="font-display text-2xl font-semibold text-balance">{t('巧狸指纹浏览器')}</h2>
        <p className="text-on-dark-soft text-sm leading-6">{t('在独立浏览器配置中管理站点会话、指纹、代理和扩展。')}</p>
      </div>
    </div>
  )
}
