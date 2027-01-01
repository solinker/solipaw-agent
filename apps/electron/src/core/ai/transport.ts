import type { AiModel, AiProtocol } from '@solipaw/contracts/ai-catalog'
import { isIPv4 } from 'node:net'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { APICallError, generateText } from 'ai'
import { runPi, type AgentPlugin, type PluginPolicy } from '@solipaw/agent-core'
import { modelSelectionSchema } from '@solipaw/api/desktop'

/** Only locally authored messages can be shown in settings or saved in the conversation. */
export class ModelRequestError extends Error {}

type Connection = { baseURL: string; apiKey?: string; protocol?: AiProtocol; metadata?: AiModel }
const invalidAddress = () => new ModelRequestError('模型服务地址无效，请使用 HTTPS 或本机 HTTP 地址。')
const invalidList = () => new ModelRequestError('模型服务未返回可用的模型列表，请手动添加模型 ID。')
const invalidReply = () => new ModelRequestError('模型服务未返回有效的文本回复。')

export function canonicalBaseURL(value: string) {
  if (!/^https?:\/\/[^/]/i.test(value) || /[\p{Cc}\s\\?#]/u.test(value)) throw invalidAddress()
  const url = URL.parse(value)
  if (!url || url.username || url.password) throw invalidAddress()
  const local = url.hostname === 'localhost' || url.hostname === '[::1]' ||
    (isIPv4(url.hostname) && url.hostname.startsWith('127.'))
  if (url.protocol !== 'https:' && !local) throw invalidAddress()
  const baseURL = url.href.replace(/\/+$/, '')
  if (baseURL.length > 2048) throw invalidAddress()
  return baseURL
}

export function checkKey(apiKey: string) {
  if (!/^[!-~]{1,8192}$/.test(apiKey)) throw new ModelRequestError('模型服务配置无效，请检查输入。')
}

function statusError(status: number) {
  if (status === 401 || status === 403) return new ModelRequestError('模型服务认证失败，请检查 API Key 和访问权限。')
  if (status === 404) return new ModelRequestError('模型服务地址或模型 ID 不正确。')
  if (status === 429) return new ModelRequestError('模型请求过于频繁或额度不足，请稍后重试。')
  if (status >= 500) return new ModelRequestError('模型服务暂时不可用，请稍后重试。')
  return new ModelRequestError('模型服务拒绝了请求，请检查模型和参数。')
}

function requestError(cause: unknown, signal: AbortSignal) {
  if (signal.aborted) return new ModelRequestError(signal.reason?.name === 'TimeoutError'
    ? '模型请求超时，请稍后重试。' : '模型请求已取消。')
  if (cause instanceof ModelRequestError) return cause
  if (APICallError.isInstance(cause) && cause.statusCode)
    return cause.statusCode < 400 ? invalidReply() : statusError(cause.statusCode)
  return new ModelRequestError('无法连接模型服务，请检查地址和网络。')
}

const direct = { redirect: 'error', credentials: 'omit', cache: 'no-store' } as const
function chatModel({ baseURL, apiKey }: Connection, modelId: string) {
  const provider = createOpenAICompatible({
    name: 'custom', baseURL, apiKey,
    // Newer GPT models reject max_tokens. Other compatible servers still require it.
    transformRequestBody: baseURL === 'https://api.openai.com/v1'
      ? ({ max_tokens, ...body }) => ({ ...body, max_completion_tokens: max_tokens })
      : undefined,
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url !== baseURL + '/chat/completions') throw invalidAddress()
      const response = await fetch(input, { ...init, ...direct })
      if (response.ok) return response
      // Error bodies can contain credentials echoed by an upstream proxy. We need only the status.
      await response.body?.cancel().catch(() => undefined)
      return new Response(null, { status: response.status })
    },
  })
  return provider.chatModel(modelId)
}

function withTimeout(signal: AbortSignal | undefined, ms: number) {
  const timeout = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function root(connection: Connection) {
  const { baseURL, protocol } = connection
  return protocol === 'anthropic-messages' && !baseURL.endsWith('/v1') ? baseURL + '/v1' : baseURL
}

function requestHeaders({ apiKey, protocol, baseURL }: Connection, list = false) {
  const headers = new Headers()
  if (protocol === 'anthropic-messages' || (list && baseURL === 'https://api.anthropic.com/v1')) {
    if (apiKey) headers.set('x-api-key', apiKey)
    headers.set('anthropic-version', '2023-06-01')
  } else if (apiKey && protocol === 'google-generative-ai') headers.set('x-goog-api-key', apiKey)
  else if (apiKey) headers.set('Authorization', 'Bearer ' + apiKey)
  return headers
}

export function checkModelPath(protocol: AiProtocol | undefined, id: string) {
  if (protocol === 'google-generative-ai' && !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id))
    throw new ModelRequestError('Gemini 模型 ID 只能包含字母、数字、点、下划线和连字符。')
}

function endpoint(connection: Connection, modelId: string, stream: boolean) {
  const base = root(connection)
  switch (connection.protocol) {
    case 'google-generative-ai':
      checkModelPath(connection.protocol, modelId)
      return base + '/models/' + modelId + (stream ? ':streamGenerateContent?alt=sse' : ':generateContent')
    case 'anthropic-messages': return base + '/messages'
    case 'openai-responses': return base + '/responses'
    default: return base + '/chat/completions'
  }
}

export async function boundedJSON(response: Response, invalid: () => ModelRequestError) {
  if (!response.body) throw invalid()
  let size = 0
  const chunks: Uint8Array[] = []
  const reader = response.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 2 * 1024 * 1024) throw invalid()
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch (error) {
    if (error instanceof SyntaxError) throw invalid()
    throw error
  } finally { await reader.cancel().catch(() => undefined) }
}

export async function discoverModels(connection: Connection, cancel?: AbortSignal) {
  const signal = withTimeout(cancel, 15_000)
  const { apiKey, protocol } = connection
  const gemini = protocol === 'google-generative-ai'
  try {
    const response = await fetch(root(connection) + (gemini ? '/models?pageSize=500' : '/models'), {
      ...direct, signal, headers: requestHeaders(connection, true),
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      if (response.status === 404 || response.status === 405) throw invalidList()
      throw statusError(response.status)
    }
    const result = await boundedJSON(response, invalidList)
    const data: unknown = gemini ? result?.models : result?.data
    if (!Array.isArray(data)) throw invalidList()
    const ids = new Set<string>()
    for (const entry of data) {
      if (gemini && (!Array.isArray(entry?.supportedGenerationMethods) ||
        !entry.supportedGenerationMethods.includes('generateContent'))) continue
      const raw = gemini ? entry?.name : entry?.id
      if (typeof raw !== 'string') continue
      const id = modelSelectionSchema.shape.modelId.safeParse(gemini ? raw.replace(/^models\//, '') : raw)
      if (!id.success || (apiKey && id.data.includes(apiKey))) continue
      try { checkModelPath(protocol, id.data) } catch { continue }
      ids.add(id.data)
      if (ids.size >= 500) break
    }
    if (!ids.size) throw invalidList()
    return [...ids]
  } catch (error) { throw requestError(error, signal) }
}

async function nativeProbe(connection: Connection, model: string, signal: AbortSignal) {
  const prompt = 'Reply with OK.'
  const protocol = connection.protocol
  const body = protocol === 'anthropic-messages'
    ? { model, max_tokens: 16, messages: [{ role: 'user', content: prompt }] }
    : protocol === 'google-generative-ai'
      ? { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 16 } }
      : { model, input: prompt, store: false, max_output_tokens: 16 }
  const headers = requestHeaders(connection)
  headers.set('Content-Type', 'application/json')
  const response = await fetch(endpoint(connection, model, false), {
    ...direct, signal, method: 'POST', headers, body: JSON.stringify(body),
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw statusError(response.status)
  }
  const result = await boundedJSON(response, invalidReply)
  const text = (part: { text?: unknown } | null) => typeof part?.text === 'string' && !!part.text.trim()
  if (result?.error) throw invalidReply()
  if (protocol === 'anthropic-messages') {
    if (Array.isArray(result?.content) && result.content.some(text)) return
  } else if (protocol === 'google-generative-ai') {
    const candidate = result?.candidates?.[0]
    if (Array.isArray(candidate?.content?.parts) && candidate.content.parts.some(text)) return
    if (candidate?.finishReason === 'MAX_TOKENS' && result.usageMetadata?.thoughtsTokenCount > 0) return
  } else {
    if (result?.status === 'incomplete' && result.incomplete_details?.reason === 'max_output_tokens' &&
        result.usage?.output_tokens_details?.reasoning_tokens > 0) return
    if (result?.status === 'completed' && Array.isArray(result.output) &&
        result.output.some((item: { content?: unknown }) => Array.isArray(item?.content) && item.content.some(text))) return
  }
  throw invalidReply()
}

export async function testConnection(connection: Connection, modelId: string, cancel?: AbortSignal) {
  const signal = withTimeout(cancel, 30_000)
  try {
    if (connection.protocol && connection.protocol !== 'openai-chat') {
      await nativeProbe(connection, modelId, signal)
      return { ok: true as const }
    }
    const result = await generateText({
      model: chatModel(connection, modelId),
      prompt: 'Reply with OK.', maxOutputTokens: 8, maxRetries: 0, abortSignal: signal,
      onWarning: () => undefined,
    })
    // A connection probe can spend its entire eight-token budget reasoning before emitting text.
    const step = result.finalStep
    const truncatedReasoning = step.finishReason === 'length' &&
      ((step.usage.outputTokenDetails.reasoningTokens ?? 0) > 0 || !!step.reasoningText?.trim())
    if (step.finishReason === 'error' || (!step.text.trim() && !truncatedReasoning)) throw invalidReply()
    return { ok: true as const }
  } catch (error) {
    throw requestError(error, signal)
  }
}

// The upstream controls every byte of a successful response, too. Withhold only
// a possible key prefix at the end of each delta so split echoes never reach SQLite.
function safeText(apiKey?: string) {
  let pending = ''
  return (delta: string, finish = false) => {
    if (!apiKey) return delta
    const text = (pending + delta).replaceAll(apiKey, '••••••••')
    pending = ''
    if (!finish) {
      let start = text.indexOf(apiKey[0]!, Math.max(0, text.length - apiKey.length + 1))
      while (start !== -1) {
        if (apiKey.startsWith(text.slice(start))) {
          pending = text.slice(start)
          return text.slice(0, start)
        }
        start = text.indexOf(apiKey[0]!, start + 1)
      }
    }
    return text
  }
}

export async function* streamReply<Progress extends object = never>(
  connection: Connection, modelId: string, systemPrompt: string,
  messages: { role: 'user' | 'assistant'; text: string }[], cancel: AbortSignal, plugins?: readonly AgentPlugin<Progress>[], policy?: PluginPolicy,
) {
  const consumer = new AbortController()
  const signal = AbortSignal.any([cancel, consumer.signal, AbortSignal.timeout(5 * 60_000)])
  const { baseURL, apiKey } = connection
  let failure: ModelRequestError | undefined
  try {
    const target = endpoint(connection, modelId, true)
    let redact = safeText(apiKey)
    const result = runPi({
      baseURL, modelId, systemPrompt, messages, signal, plugins, policy, protocol: connection.protocol ?? 'openai-chat', metadata: connection.metadata,
      noProgress: () => new ModelRequestError('工具连续调用失败，已停止。请核对任务状态和模型的工具调用能力。'),
      invalidReply, limitReached: () => new ModelRequestError('已达到本轮请求上限，请核对任务进度后继续。'),
      containsSecret: text => !!apiKey && text.includes(apiKey),
      async request(input, init) {
        const url = input instanceof Request ? input.url : String(input)
        const beta = connection.protocol === 'anthropic-messages' && url === target + '?beta=true'
        if ((url !== target && !beta) || init?.method?.toUpperCase() !== 'POST')
          throw (failure = invalidAddress())
        // Do not forward credentials or organization headers inferred by a provider SDK.
        const headers = requestHeaders(connection)
        headers.set('Content-Type', 'application/json')
        headers.set('Accept', 'text/event-stream')
        const response = await fetch(target, { ...direct, method: 'POST', headers, body: init.body,
          signal: init.signal ? AbortSignal.any([init.signal, signal]) : signal,
        }).catch(() => { throw (failure = new ModelRequestError('无法连接模型服务，请检查地址和网络。')) })
        if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
          await response.body?.cancel().catch(() => undefined)
          throw (failure = response.ok ? invalidReply() : statusError(response.status))
        }
        return response
      },
    })
    for await (const part of result) {
      signal.throwIfAborted()
      if (typeof part !== 'string') {
        // Tool progress discards any withheld prefix of the pre-activation preamble.
        redact = safeText(apiKey)
        yield part
        continue
      }
      const text = redact(part)
      if (text) yield text
    }
    signal.throwIfAborted()
    const tail = redact('', true)
    if (tail) yield tail
  } catch (error) {
    throw requestError(failure ?? error, signal)
  } finally {
    consumer.abort()
  }
}
