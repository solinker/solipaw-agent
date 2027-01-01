import { aiCatalogSchema } from './ai-catalog.js'

// Frozen v1 bootstrap for PostgreSQL and offline installations. Subsequent changes are published in Admin.
const presets = [
  {
    id: 'deepseek', name: 'DeepSeek', category: '模型厂商', popular: true,
    description: 'DeepSeek Flash · V4 Pro', keywords: '深度求索 深度搜索 deepseek-chat deepseek-reasoner',
    baseURL: 'https://api.deepseek.com', keyURL: 'https://platform.deepseek.com/api_keys',
    models: ['deepseek-flash', 'deepseek-v4-pro'],
  },
  {
    id: 'openai', name: 'OpenAI', category: '模型厂商', popular: true,
    description: 'GPT-5.4 · GPT-4.1', keywords: 'ChatGPT',
    baseURL: 'https://api.openai.com/v1', keyURL: 'https://platform.openai.com/api-keys',
    models: ['gpt-5.4-mini', 'gpt-5.4', 'gpt-4.1-mini', 'gpt-4.1'],
  },
  {
    id: 'anthropic', name: 'Anthropic', category: '模型厂商', popular: true,
    description: 'Claude Sonnet · Opus · Haiku',
    baseURL: 'https://api.anthropic.com/v1', keyURL: 'https://platform.claude.com/settings/keys',
    models: ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'],
  },
  {
    id: 'qwen', name: '阿里云百炼', nameEn: 'Alibaba Cloud', category: '模型厂商', popular: true,
    description: '通义千问 · Qwen', descriptionEn: 'Model Studio · Qwen', keywords: 'Alibaba DashScope 阿里巴巴',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', keyURL: 'https://bailian.console.aliyun.com/?tab=model#/api-key',
    models: ['qwen-plus', 'qwen-flash', 'qwen-max'],
  },
  {
    id: 'gemini', name: 'Google Gemini', category: '模型厂商', popular: true,
    description: 'Gemini Flash · Pro', keywords: '谷歌 Google AI Studio',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', keyURL: 'https://aistudio.google.com/apikey',
    models: ['gemini-flash-latest', 'gemini-pro-latest', 'gemini-flash-lite-latest'],
  },
  {
    id: 'kimi', name: 'Kimi', category: '模型厂商', popular: true,
    description: '月之暗面 · Moonshot AI', descriptionEn: 'Moonshot AI · China', keywords: 'Moonshot Kimi K2',
    baseURL: 'https://api.moonshot.cn/v1', keyURL: 'https://platform.moonshot.cn/console/api-keys',
    models: ['kimi-k3', 'kimi-k3.1-pro', 'kimi-k2.6'],
  },
  {
    id: 'zhipu', name: '智谱开放平台', nameEn: 'Zhipu AI', category: '模型厂商', popular: true,
    description: 'GLM-5.4 · GLM-5.3 Flash', keywords: '智谱清言 Zhipu BigModel',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4', keyURL: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys',
    models: ['glm-5.3-flash', 'glm-5.4', 'glm-5.3'],
  },
  {
    id: 'openrouter', name: 'OpenRouter', category: '聚合平台', popular: true,
    description: '多厂商模型与自动路由', descriptionEn: 'Multi-provider routing', keywords: 'Claude GPT Gemini',
    baseURL: 'https://openrouter.ai/api/v1', keyURL: 'https://openrouter.ai/settings/keys',
    models: ['openrouter/auto', 'openai/gpt-5.4-mini', 'anthropic/claude-sonnet-4.6'],
  },
  {
    id: 'ollama', name: 'Ollama', category: '本地部署', popular: true,
    description: '本地模型 · 11434', descriptionEn: 'Local models · 11434', baseURL: 'http://127.0.0.1:11434/v1', models: [],
  },
  {
    id: 'doubao', name: '火山方舟', nameEn: 'Volcengine Ark', category: '模型厂商',
    description: '豆包 · Doubao Seed', descriptionEn: 'Doubao Seed', keywords: '火山引擎 字节跳动 Volcengine ByteDance',
    baseURL: 'https://ark.cn-beijing.volces.com/api/v3', keyURL: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    models: ['doubao-seed-2-0-lite-260428', 'doubao-seed-2-0-pro-260215'],
  },
  {
    id: 'minimax', name: 'MiniMax', category: '模型厂商',
    description: 'MiniMax M3 · M2.7', keywords: '海螺 稀宇',
    baseURL: 'https://api.minimaxi.com/v1', keyURL: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    models: ['MiniMax-M3', 'MiniMax-M2.7'],
  },
  {
    id: 'siliconflow', name: '硅基流动', nameEn: 'SiliconFlow', category: '聚合平台',
    description: 'SiliconFlow · Qwen · DeepSeek',
    baseURL: 'https://api.siliconflow.cn/v1', keyURL: 'https://cloud.siliconflow.cn/account/ak',
    models: ['Qwen/Qwen3-8B', 'deepseek-ai/DeepSeek-V3.2'],
  },
  {
    id: 'mimo', name: '小米 MiMo', nameEn: 'Xiaomi MiMo', category: '模型厂商',
    description: 'MiMo V2.6 Flash · Pro', keywords: 'Xiaomi',
    baseURL: 'https://api.xiaomimimo.com/v1', keyURL: 'https://platform.xiaomimimo.com/#/console/api-keys',
    models: ['mimo-v2.6-flash', 'mimo-v2.6-pro'],
  },
  {
    id: 'baidu', name: '百度千帆', nameEn: 'Baidu Qianfan', category: '模型厂商',
    description: '文心一言 · ERNIE', descriptionEn: 'ERNIE', keywords: 'Baidu Qianfan',
    baseURL: 'https://qianfan.baidubce.com/v2', keyURL: 'https://console.bce.baidu.com/qianfan/ais/console/apiKey',
    models: ['ernie-4.5-turbo-32k', 'ernie-4.5-turbo-128k'],
  },
  {
    id: 'hunyuan', name: '腾讯混元', nameEn: 'Tencent Hunyuan', category: '模型厂商',
    description: 'Hunyuan Lite · Turbo', keywords: 'Tencent',
    baseURL: 'https://api.hunyuan.cloud.tencent.com/v1', keyURL: 'https://console.cloud.tencent.com/hunyuan/api-key',
    models: ['hunyuan-lite', 'hunyuan-turbo'],
  },
  {
    id: 'xai', name: 'xAI', category: '模型厂商',
    description: 'Grok 4.3 · Grok 4.5',
    baseURL: 'https://api.x.ai/v1', keyURL: 'https://console.x.ai/',
    models: ['grok-4.3', 'grok-4.5'],
  },
  {
    id: 'mistral', name: 'Mistral AI', category: '模型厂商',
    description: 'Mistral Small · Large',
    baseURL: 'https://api.mistral.ai/v1', keyURL: 'https://console.mistral.ai/api-keys',
    models: ['mistral-small-latest', 'mistral-medium-latest', 'mistral-large-latest'],
  },
  {
    id: 'zai', name: 'Z.ai', category: '模型厂商',
    description: '智谱 GLM · 国际站', descriptionEn: 'GLM · International', keywords: 'Zhipu',
    baseURL: 'https://api.z.ai/api/paas/v4', keyURL: 'https://z.ai/manage-apikey/apikey-list',
    models: ['glm-5.3-flash', 'glm-5.4', 'glm-5.3'],
  },
  {
    id: 'groq', name: 'Groq', category: '聚合平台',
    description: 'GPT-OSS · Qwen',
    baseURL: 'https://api.groq.com/openai/v1', keyURL: 'https://console.groq.com/keys',
    models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
  },
  {
    id: 'opencode', name: 'OpenCode', category: '聚合平台',
    description: 'OpenCode Inference', keywords: 'Zen',
    baseURL: 'https://opencode.ai/inference/openai/v1', keyURL: 'https://opencode.ai/console',
    models: ['deepseek-v4-pro', 'glm-5.3-flash', 'kimi-k3'],
  },
  {
    id: 'nvidia', name: 'NVIDIA NIM', category: '聚合平台',
    description: 'Nemotron · Kimi · GLM', keywords: '英伟达',
    baseURL: 'https://integrate.api.nvidia.com/v1', keyURL: 'https://build.nvidia.com/',
    models: ['moonshotai/kimi-k3.1-pro', 'z-ai/glm-5.3-flash'],
  },
  {
    id: 'together', name: 'Together AI', category: '聚合平台',
    description: 'DeepSeek · Kimi · Qwen',
    baseURL: 'https://api.together.ai/v1', keyURL: 'https://api.together.ai/settings/api-keys',
    models: ['deepseek-ai/DeepSeek-V4.1-Flash', 'moonshotai/Kimi-K3', 'Qwen/Qwen3.5-9B'],
  },
  {
    id: 'fireworks', name: 'Fireworks AI', category: '聚合平台',
    description: 'GLM · Kimi',
    baseURL: 'https://api.fireworks.ai/inference/v1', keyURL: 'https://app.fireworks.ai/settings/users/api-keys',
    models: ['accounts/fireworks/models/glm-5p3-flash', 'accounts/fireworks/models/kimi-k3'],
  },
  {
    id: 'huggingface', name: 'Hugging Face', category: '聚合平台',
    description: 'Inference Providers', keywords: 'HF',
    baseURL: 'https://router.huggingface.co/v1', keyURL: 'https://huggingface.co/settings/tokens',
    models: ['zai-org/GLM-5.3-Flash', 'zai-org/GLM-5.4'],
  },
  {
    id: 'cerebras', name: 'Cerebras', category: '聚合平台',
    description: 'GPT-OSS · Qwen',
    baseURL: 'https://api.cerebras.ai/v1', keyURL: 'https://cloud.cerebras.ai/platform',
    models: ['gpt-oss-120b', 'qwen-3.8-27b'],
  },
  {
    id: 'lmstudio', name: 'LM Studio', category: '本地部署',
    description: '本地模型 · 1234', descriptionEn: 'Local models · 1234', baseURL: 'http://127.0.0.1:1234/v1', models: [],
  },
  {
    id: 'vllm', name: 'vLLM', category: '本地部署',
    description: '本地模型 · 8000', descriptionEn: 'Local models · 8000', baseURL: 'http://127.0.0.1:8000/v1', models: [],
  },
]

export const bundledAiCatalog = aiCatalogSchema.parse({
  schemaVersion: 1, revision: 1,
  providers: presets.map((row, index) => ({
    nameEn: '', descriptionEn: '', keywords: '', popular: false, enabled: true, order: (index + 1) * 10,
    ...row, icon: row.id, protocol: 'openai-chat', requiresKey: row.category !== '本地部署',
    models: row.models.map((id, i) => ({
      id, name: id, order: (i + 1) * 10, recommended: i === 0, enabled: true, deprecated: false, capabilities: [],
    })),
  })),
})
