import { createHmac, randomUUID } from 'node:crypto'
import { APIError } from 'payload'
import { z } from 'zod'

/**
 * Alibaba Cloud Captcha 2.0 for the public account forms (docs/registration-security.md). The page sends the
 * `captchaVerifyParam` the captcha script produced; the server checks it with `VerifyIntelligentCaptcha` against
 * the configured scene. A parameter can be checked only once.
 */
export type CaptchaRegion = 'cn' | 'sgp'

export interface HumanCheckConfig {
  prefix: string
  sceneId: string
  region: CaptchaRegion
  accessKeyId: string
  accessKeySecret: string
}

/** What a page needs to run the captcha; never the access key. */
export interface HumanCheckPublicConfig {
  captcha: { prefix: string; sceneId: string; region: CaptchaRegion } | null
  unavailable: boolean
}

/** A rejected or missing captcha. `HUMAN_CHECK_FAILED` makes the captcha script ask the visitor to solve a challenge. */
export class HumanCheckError extends APIError {
  constructor(
    message: string,
    readonly code: 'HUMAN_CHECK_REQUIRED' | 'HUMAN_CHECK_FAILED'
  ) {
    super(message, 400)
  }
}

const unavailable = () => new APIError('人机验证服务暂时不可用，请稍后重试', 503)
export const humanCheckRequired = () => new HumanCheckError('请完成人机验证后再试', 'HUMAN_CHECK_REQUIRED')
const rejected = () => new HumanCheckError('人机验证未通过或已过期，请重新验证后再试', 'HUMAN_CHECK_FAILED')

const endpoints: Record<CaptchaRegion, string> = {
  cn: 'https://captcha.cn-shanghai.aliyuncs.com/',
  sgp: 'https://captcha.ap-southeast-1.aliyuncs.com/',
}
const verificationTimeoutMs = 5_000
const identifier = /^[A-Za-z0-9_-]{1,64}$/

/** Only an entirely unconfigured non-production environment can omit verification. */
export function humanCheckConfig(): HumanCheckConfig | null {
  const prefix = process.env.ALIYUN_CAPTCHA_PREFIX?.trim() ?? ''
  const sceneId = process.env.ALIYUN_CAPTCHA_SCENE_ID?.trim() ?? ''
  const accessKeyId = process.env.ALIYUN_CAPTCHA_ACCESS_KEY_ID?.trim() ?? ''
  const accessKeySecret = process.env.ALIYUN_CAPTCHA_ACCESS_KEY_SECRET?.trim() ?? ''
  const region = process.env.ALIYUN_CAPTCHA_REGION?.trim() || 'cn'
  if (process.env.NODE_ENV !== 'production' && !prefix && !sceneId && !accessKeyId && !accessKeySecret) return null
  if (
    !identifier.test(prefix) ||
    !identifier.test(sceneId) ||
    !accessKeyId ||
    !accessKeySecret ||
    (region !== 'cn' && region !== 'sgp')
  )
    throw unavailable()
  return { prefix, sceneId, region, accessKeyId, accessKeySecret }
}

/** Pages receive only public data, never the access key. */
export function humanCheckPublicConfig(): HumanCheckPublicConfig {
  try {
    const config = humanCheckConfig()
    return {
      captcha: config && { prefix: config.prefix, sceneId: config.sceneId, region: config.region },
      unavailable: false,
    }
  } catch {
    return { captcha: null, unavailable: true }
  }
}

export const captchaVerifyParamField = z
  .string()
  .min(1, '请完成人机验证后再试')
  .max(12_288, '人机验证参数无效')
  .optional()

const verificationResult = z.object({
  Code: z.string().optional(),
  Result: z.object({ VerifyResult: z.boolean(), VerifyCode: z.string().optional() }).optional(),
})

/** RFC 3986 encoding as Alibaba Cloud's RPC signature requires. */
function percentEncode(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** Alibaba Cloud RPC signature version 1.0: HMAC-SHA1 over the method and the sorted, encoded parameters. */
export function rpcSignature(method: 'GET' | 'POST', parameters: Record<string, string>, accessKeySecret: string) {
  return createHmac('sha1', `${accessKeySecret}&`)
    .update(`${method}&${percentEncode('/')}&${percentEncode(canonicalQuery(parameters))}`)
    .digest('base64')
}

function canonicalQuery(parameters: Record<string, string>) {
  return Object.keys(parameters)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(parameters[key]!)}`)
    .join('&')
}

/** A signed RPC request body for the captcha API. */
export function signedCaptchaRequest(
  config: Pick<HumanCheckConfig, 'accessKeyId' | 'accessKeySecret'>,
  parameters: Record<string, string>,
  now = new Date(),
  nonce: string = randomUUID()
): string {
  const all: Record<string, string> = {
    ...parameters,
    Format: 'JSON',
    Version: '2023-03-05',
    AccessKeyId: config.accessKeyId,
    SignatureMethod: 'HMAC-SHA1',
    SignatureVersion: '1.0',
    SignatureNonce: nonce,
    Timestamp: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
  }
  return `${canonicalQuery(all)}&Signature=${percentEncode(rpcSignature('POST', all, config.accessKeySecret))}`
}

export async function verifyHumanCheck(
  config: HumanCheckConfig | null,
  captchaVerifyParam: string | undefined,
  requestSignal: AbortSignal
): Promise<void> {
  if (!config) return
  if (!captchaVerifyParam) throw humanCheckRequired()
  let result: z.infer<typeof verificationResult>
  let status: number
  try {
    const response = await fetch(endpoints[config.region], {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: signedCaptchaRequest(config, {
        Action: 'VerifyIntelligentCaptcha',
        CaptchaVerifyParam: captchaVerifyParam,
        // Checked on the server too, so a page cannot switch to a laxer scene.
        SceneId: config.sceneId,
      }),
      cache: 'no-store',
      signal: AbortSignal.any([requestSignal, AbortSignal.timeout(verificationTimeoutMs)]),
    })
    status = response.status
    result = verificationResult.parse(await response.json())
  } catch {
    console.warn(JSON.stringify({ event: 'human_check_unreachable' }))
    throw unavailable()
  }
  if (status !== 200 || !result.Result) {
    // Wrong keys, an account without the service, or a provider fault: never the visitor's doing.
    console.warn(JSON.stringify({ event: 'human_check_unavailable', status, code: result.Code }))
    throw unavailable()
  }
  if (!result.Result.VerifyResult) {
    // F005, F006 and F012 mean the page and server scenes differ: a configuration fault worth seeing in the log.
    console.warn(JSON.stringify({ event: 'human_check_rejected', code: result.Result.VerifyCode }))
    throw rejected()
  }
}
