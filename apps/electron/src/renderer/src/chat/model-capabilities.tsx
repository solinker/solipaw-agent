import { Brain, Eye, Wrench } from 'lucide-react'
import type { AiModel } from '@solipaw/contracts/ai-catalog'
import { useLocale } from '@/i18n/locale-provider'

export type ModelCapabilities = { providerId: string; models: AiModel[] }[]

const features = {
  tools: { icon: Wrench, label: '工具调用' },
  vision: { icon: Eye, label: '视觉' },
  reasoning: { icon: Brain, label: '推理' },
}

export function CapabilityIcons({ model }: { model?: AiModel }) {
  const { t } = useLocale()
  if (!model) return null
  const limits = [model.contextWindow && t('上下文 {count}', { count: model.contextWindow }),
    model.maxOutput && t('输出上限 {count}', { count: model.maxOutput })].filter(Boolean)
  return <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs">
    {model.toolsUnsupported && <span>{t('无工具调用')}</span>}
    {model.capabilities.map(key => {
      const { label, icon: Icon } = features[key]
      return <span key={key} title={[t(label), ...limits].join(' · ')} role="img" aria-label={t(label)}>
        <Icon className="size-3.5" aria-hidden />
      </span>
    })}
  </span>
}
