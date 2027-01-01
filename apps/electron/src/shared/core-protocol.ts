import { kernelFamilySchema } from '@solipaw/contracts'
import { z } from 'zod'
import { desktopUpdateIdSchema } from '@solipaw/contracts/desktop-release'

/** main ↔ core（utility process）之间经 parentPort 传递的控制消息。业务请求不走这里。 */

export const coreConfigSchema = z.strictObject({
  development: z.boolean().optional(),
  version: z.string(),
  updateBlocked: z.boolean().optional(),
  platform: z.enum(['darwin', 'win32', 'linux']),
  arch: z.string(),
  dataDirectory: z.string().min(1),
  logsDirectory: z.string().min(1),
  serverOrigin: z.string().url(),
  /** safeStorage 解出的 256 位本地密钥（base64）；系统加密不可用时为 null，本机凭据功能关闭。 */
  localKey: z.string().nullable(),
  /** 检查更新用的 ID（main 的 `readUpdateId`）：登记设备时带上，服务器据此算灰度分组。 */
  updateId: desktopUpdateIdSchema,
})
export type CoreConfig = z.infer<typeof coreConfigSchema>

export const mainToCoreSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('init'), config: coreConfigSchema }),
  /** 附带一个 MessagePort（ports[0]），core 在上面提供页面的 oRPC 服务。 */
  z.strictObject({ type: z.literal('connect') }),
  z.strictObject({ type: z.literal('shutdown') }),
  z.strictObject({ type: z.literal('updateAdmission'), blocked: z.boolean() }),
  /** 系统唤醒、窗口获得焦点：检查会话续期。 */
  z.strictObject({ type: z.literal('wake') }),
  /** 系统转来的 solipaw://auth/ready 与 solipaw://auth/handoff 回调。 */
  z.strictObject({ type: z.literal('desktopCallback'), url: z.string().max(2048) }),
  z.strictObject({ type: z.literal('kernelFile'), id: z.string().uuid(), selection: z.string().max(4096).nullable() }),
])
export type MainToCore = z.infer<typeof mainToCoreSchema>

export const coreToMainSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ready') }),
  z.strictObject({ type: z.literal('chooseKernelFile'), family: kernelFamilySchema, id: z.string().uuid() }),
  z.strictObject({ type: z.literal('activity'), blocked: z.boolean(), count: z.number().int().nonnegative() }),
  z.strictObject({ type: z.literal('closed') }),
  z.strictObject({
    type: z.literal('notify'),
    title: z.string().min(1).max(80),
    body: z.string().max(400),
  }),
  z.strictObject({ type: z.literal('revealPath'), path: z.string().min(1).max(2200) }),
  /** 在系统浏览器中打开 URL；main 只放行服务器的 OAuth 授权页面。 */
  z.strictObject({ type: z.literal('openExternal'), url: z.string().url().max(4096) }),
  /** 内置浏览器内核的安装状态：main 显示 Dock / 任务栏进度，下载结束且窗口不在前台时发系统通知。 */
  z.strictObject({
    type: z.literal('kernelState'),
    status: z.enum(['ready', 'missing', 'downloading', 'installing', 'failed']),
    /** 下载中已完成的比例。 */
    fraction: z.number().min(0).max(1).optional(),
    error: z.string().max(400).optional(),
    /** 没有人在等的下载（预下载）：不显示进度，结束时也不通知。 */
    quiet: z.literal(true).optional(),
  }),
  z.strictObject({
    type: z.literal('log'),
    level: z.enum(['info', 'warn', 'error']),
    event: z.string().regex(/^[a-z0-9_.]{1,80}$/),
    detail: z.string().max(2000).optional(),
  }),
])
export type CoreToMain = z.infer<typeof coreToMainSchema>
