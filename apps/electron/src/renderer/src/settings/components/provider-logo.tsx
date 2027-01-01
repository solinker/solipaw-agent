import { Server } from 'lucide-react'
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg'
import openai from '@lobehub/icons-static-svg/icons/openai.svg'
import anthropic from '@lobehub/icons-static-svg/icons/claude-color.svg'
import qwen from '@lobehub/icons-static-svg/icons/qwen-color.svg'
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import kimi from '@lobehub/icons-static-svg/icons/kimi-color.svg'
import zhipu from '@lobehub/icons-static-svg/icons/zhipu-color.svg'
import openrouter from '@lobehub/icons-static-svg/icons/openrouter.svg'
import ollama from '@lobehub/icons-static-svg/icons/ollama.svg'
import doubao from '@lobehub/icons-static-svg/icons/doubao-color.svg'
import minimax from '@lobehub/icons-static-svg/icons/minimax-color.svg'
import siliconflow from '@lobehub/icons-static-svg/icons/siliconcloud-color.svg'
import mimo from '@lobehub/icons-static-svg/icons/xiaomimimo.svg'
import baidu from '@lobehub/icons-static-svg/icons/baidu-color.svg'
import hunyuan from '@lobehub/icons-static-svg/icons/hunyuan-color.svg'
import xai from '@lobehub/icons-static-svg/icons/grok.svg'
import mistral from '@lobehub/icons-static-svg/icons/mistral-color.svg'
import zai from '@lobehub/icons-static-svg/icons/zai.svg'
import groq from '@lobehub/icons-static-svg/icons/groq.svg'
import opencode from '@lobehub/icons-static-svg/icons/opencode.svg'
import nvidia from '@lobehub/icons-static-svg/icons/nvidia-color.svg'
import together from '@lobehub/icons-static-svg/icons/together-color.svg'
import fireworks from '@lobehub/icons-static-svg/icons/fireworks-color.svg'
import huggingface from '@lobehub/icons-static-svg/icons/huggingface-color.svg'
import cerebras from '@lobehub/icons-static-svg/icons/cerebras-color.svg'
import lmstudio from '@lobehub/icons-static-svg/icons/lmstudio.svg'
import vllm from '@lobehub/icons-static-svg/icons/vllm-color.svg'
import { cn } from '@solipaw/ui/lib/utils'
import type { ProviderPreset } from '../lib/provider-presets'

const logos: Record<string, string> = {
  deepseek, openai, anthropic, qwen, gemini, kimi, zhipu, openrouter, ollama, doubao, minimax,
  siliconflow, mimo, baidu, hunyuan, xai, mistral, zai, groq, opencode, nvidia, together,
  fireworks, huggingface, cerebras, lmstudio, vllm,
}

const monochrome = new Set(['openai', 'openrouter', 'ollama', 'mimo', 'xai', 'zai', 'groq', 'opencode', 'lmstudio'])

export function ProviderLogo({ preset }: { preset?: ProviderPreset }) {
  const icon = preset?.icon ?? ''
  if (preset?.logo) return <img alt="" draggable={false} src={preset.logo} className="size-8 shrink-0 object-contain" />
  if (!Object.hasOwn(logos, icon)) return <Server aria-hidden className="text-muted-foreground size-7 shrink-0" />
  return <img alt="" draggable={false} src={logos[icon]}
    className={cn('size-8 shrink-0 object-contain', monochrome.has(icon) && 'dark:invert',
      icon === 'kimi' && 'dark:invert dark:hue-rotate-180')} />
}
