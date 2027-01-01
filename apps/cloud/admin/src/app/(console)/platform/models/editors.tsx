'use client'

import { useState } from 'react'
import { aiProtocols, aiProtocolSchema, protocolEndpoint, protocolExamples, protocolNames, aiCapabilities, aiCatalogCategories, aiModelSchema, aiProviderSchema,
  type AiProvider, type AiModel, type AiCatalogAction } from '@solipaw/contracts/ai-catalog'
import { bundledAiCatalog } from '@solipaw/contracts/ai-catalog-seed'
import { Input } from '@solipaw/ui/components/input'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { Label } from '@solipaw/ui/components/label'
import { NativeSelect, NativeSelectOption } from '@solipaw/ui/components/native-select'
import { FormDialog, Labeled, formText } from '@/components/catalog-ui'
import { FormSection } from '@/components/ops-ui'

type WithoutToken<T> = T extends unknown ? Omit<T, 'token'> : never
export type Save = (action: WithoutToken<AiCatalogAction>) => Promise<void>
export const capabilities = { vision: '视觉', tools: '工具调用', reasoning: '推理' }
type EditorProps = { save: Save; close: () => void }

function Flag({ name, label, checked }: { name: string; label: string; checked?: boolean }) {
  return <Label className="gap-2"><Checkbox name={name} defaultChecked={!!checked} />{label}</Label>
}

function field(name: string, label: string, value?: string | number, props?: React.ComponentProps<'input'>) {
  return <Labeled label={label} htmlFor={name}>
    <Input id={name} name={name} defaultValue={value} autoComplete="off" {...props} />
  </Labeled>
}

const order = { type: 'number', min: 0, max: 999999, required: true }
async function readLogo(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || !file.size) return
  if (file.type !== 'image/png' || file.size > 16000) throw new Error('请上传不超过 16 KB 的 PNG 图片。')
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取图标失败。'))
    reader.readAsDataURL(file)
  })
}

export function ProviderEditor({ provider: p, save, close }: EditorProps & { provider?: AiProvider }) {
  const [protocol, setProtocol] = useState(p?.protocol ?? 'openai-chat')
  const [baseURL, setBaseURL] = useState(p?.baseURL ?? '')
  async function submit(data: FormData) {
    const get = (name: string) => formText(data, name)
    const logo = await readLogo(data.get('logo')) ?? (data.has('removeLogo') ? undefined : p?.logo)
    const parsed = aiProviderSchema.safeParse({
      id: p?.id ?? get('id'), name: get('name'), nameEn: get('nameEn'), keywords: get('keywords'),
      description: get('description'), descriptionEn: get('descriptionEn'), category: get('category'),
      popular: data.has('popular'), enabled: data.has('enabled'), order: Number(get('order')),
      icon: get('icon') || undefined, logo, protocol, requiresKey: data.has('requiresKey'),
      baseURL: get('baseURL').replace(/\/+$/, ''), keyURL: get('keyURL') || undefined,
      docsURL: get('docsURL') || undefined, siteURL: get('siteURL') || undefined, minVersion: get('minVersion') || undefined,
    })
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || '请检查服务商信息。')
    await save({ action: 'saveProvider', create: !p, provider: parsed.data })
  }
  return <FormDialog title={p ? '编辑服务商' : '新增服务商'} size="lg" onClose={close} onSave={submit}
    description="每个接入地址单独建一条记录。国内站、国际站或订阅端点可共用图标，名称请注明区别。" confirmLabel="保存草稿">
    <FormSection title="目录展示" columns={3}>
      {field('id', '唯一标识', p?.id, { required: true, readOnly: !!p, pattern: '[a-z0-9][a-z0-9\\-]{0,63}', placeholder: '小写字母、数字和连字符' })}
      {field('name', '服务商名称', p?.name, { required: true, maxLength: 100 })}
      {field('nameEn', '英文名称', p?.nameEn, { maxLength: 100 })}
      <Labeled label="分类" htmlFor="category">
        <NativeSelect className="w-full" name="category" id="category" defaultValue={p?.category}>
          {aiCatalogCategories.map(value => <NativeSelectOption value={value} key={value}>{value}</NativeSelectOption>)}
        </NativeSelect>
      </Labeled>
      {field('order', '排序（小值优先）', p?.order ?? 100, order)}
      {field('keywords', '搜索别名', p?.keywords, { placeholder: '用空格分隔', maxLength: 500 })}
      {field('description', '简介', p?.description, { maxLength: 200 })}
      {field('descriptionEn', '英文简介', p?.descriptionEn, { maxLength: 200 })}
      {field('minVersion', '最低客户端版本', p?.minVersion, { placeholder: '不限，例如 1.0.0', pattern: '[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}' })}
      <Labeled label="内置图标" htmlFor="icon">
        <NativeSelect className="w-full" name="icon" id="icon" defaultValue={p?.icon ?? ''}>
          <NativeSelectOption value="">通用图标</NativeSelectOption>
          {bundledAiCatalog.providers.map(item => <NativeSelectOption key={item.id} value={item.id}>{item.name}</NativeSelectOption>)}
        </NativeSelect>
      </Labeled>
      <Labeled className="sm:col-span-2" label="自定义图标（优先使用，PNG ≤ 16 KB，建议 96 × 96）" htmlFor="logo">
        <Input type="file" accept="image/png" id="logo" name="logo" />
        {p?.logo && <Flag name="removeLogo" label="移除当前自定义图标" />}
      </Labeled>
      <Flag name="enabled" label="发布时上架" checked={p?.enabled ?? true} />
      <Flag name="popular" label="列入常用服务商" checked={p?.popular} />
    </FormSection>
    <FormSection title="接口与认证" description="用户会将密钥发送至此地址，请核实域名。仅本地部署允许回环 HTTP 地址。">
      <Labeled label="接口协议" htmlFor="protocol">
        <NativeSelect className="w-full" id="protocol" value={protocol} onChange={event => {
          const next = aiProtocolSchema.parse(event.target.value)
          setProtocol(next)
          setBaseURL(protocolEndpoint(baseURL.trim().replace(/\/+$/, ''), next))
        }}>
          {aiProtocols.map(value => <NativeSelectOption key={value} value={value}>{protocolNames[value]}</NativeSelectOption>)}
        </NativeSelect>
      </Labeled>
      <Labeled label="API 根地址" htmlFor="baseURL">
        <Input id="baseURL" name="baseURL" value={baseURL} onChange={event => setBaseURL(event.target.value)}
          required type="url" placeholder={protocolExamples[protocol]} />
      </Labeled>
      {field('keyURL', '密钥申请地址', p?.keyURL, { type: 'url' })}
      {field('siteURL', '官方网站', p?.siteURL, { type: 'url' })}
      {field('docsURL', '开发文档', p?.docsURL, { type: 'url' })}
      <Flag name="requiresKey" label="需要 API Key" checked={p?.requiresKey ?? true} />
    </FormSection>
  </FormDialog>
}

export function ModelEditor({ provider, providers, model: m, save, close }: EditorProps & { provider: AiProvider; providers: AiProvider[]; model?: AiModel }) {
  async function submit(data: FormData) {
    const get = (name: string) => formText(data, name)
    const model = aiModelSchema.safeParse({
      id: get('modelId'), name: get('modelName') || get('modelId'), order: Number(get('modelOrder')),
      enabled: data.has('enabled'), deprecated: data.has('deprecated'), recommended: data.has('recommended'),
      contextWindow: get('contextWindow') ? Number(get('contextWindow')) : undefined,
      maxOutput: get('maxOutput') ? Number(get('maxOutput')) : undefined,
      capabilities: aiCapabilities.filter(key => key === 'tools' ? get('tools') === 'supported' : data.has(key)),
      toolsUnsupported: get('tools') === 'unsupported' ? true : undefined,
    })
    if (!model.success) throw new Error(model.error.issues[0]?.message || '请检查模型信息。')
    await save({ action: 'saveModel', providerId: m ? provider.id : get('owner'), previousId: m?.id, model: model.data })
  }
  return <FormDialog title={m ? '编辑模型' : '新增模型'} description={m ? provider.name + ' · ' + provider.baseURL : '请选择提供此模型的服务商。'}
    onClose={close} onSave={submit} confirmLabel="保存草稿">
    {!m && <Labeled label="所属服务商" htmlFor="owner">
      <NativeSelect name="owner" id="owner" defaultValue={provider.id} className="w-full">
        {providers.map(item => <NativeSelectOption key={item.id} value={item.id}>{item.name}</NativeSelectOption>)}
      </NativeSelect>
    </Labeled>}
    <FormSection>
      {field('modelId', '模型 ID', m?.id, { required: true, maxLength: 256 })}
      {field('modelName', '显示名称', m?.name, { maxLength: 256, placeholder: '默认使用模型 ID' })}
      {field('contextWindow', '上下文长度（tokens）', m?.contextWindow, { type: 'number', min: 1 })}
      {field('maxOutput', '输出上限（tokens）', m?.maxOutput, { type: 'number', min: 1 })}
      {field('modelOrder', '排序（小值优先）', m?.order ?? 100, order)}
    </FormSection>
    <FormSection title="模型能力" columns={3}>
      {aiCapabilities.filter(key => key !== 'tools').map(key =>
        <Flag key={key} name={key} label={capabilities[key]} checked={m?.capabilities.includes(key)} />)}
      <Labeled label="工具调用" htmlFor="tools" description="不支持时，桌面端将禁用浏览器助手。">
        <NativeSelect className="w-full" name="tools" id="tools"
          defaultValue={m?.toolsUnsupported ? 'unsupported' : m?.capabilities.includes('tools') ? 'supported' : 'unknown'}>
          <NativeSelectOption value="unknown">未声明</NativeSelectOption>
          <NativeSelectOption value="supported">支持</NativeSelectOption>
          <NativeSelectOption value="unsupported">不支持</NativeSelectOption>
        </NativeSelect>
      </Labeled>
    </FormSection>
    <FormSection title="展示策略" columns={3} description="新增配置时，预选排序最靠前且未弃用的推荐模型。">
      <Flag name="enabled" label="发布时上架" checked={m?.enabled ?? true} />
      <Flag name="recommended" label="推荐" checked={m?.recommended} />
      <Flag name="deprecated" label="已弃用" checked={m?.deprecated} />
    </FormSection>
  </FormDialog>
}
