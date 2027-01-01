import { oc } from '@orpc/contract'
import { z } from 'zod'
import { desktopUpdateIdSchema } from '@solipaw/contracts/desktop-release'
import { byIdInput, idSchema, nameSchema, removedOutput, timestampSchema } from './common.js'

export const devicePlatformSchema = z.enum(['darwin', 'win32', 'linux'])

export const deviceSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  platform: devicePlatformSchema,
  appVersion: z.string(),
  lastSeenAt: timestampSchema,
  createdAt: timestampSchema,
})
export type Device = z.infer<typeof deviceSchema>

export const devicesContract = {
  /** Idempotent per account and installation; call at every start to refresh `lastSeenAt`. */
  register: oc
    .input(
      z.strictObject({
        installationId: z.uuid(),
        name: nameSchema.max(100),
        platform: devicePlatformSchema,
        appVersion: z.string().trim().min(1).max(50),
        /** 这台电脑检查更新用的 ID（`.updaterId`）：服务器按它算灰度分组、记录更新失败。早于灰度发布的客户端不带。 */
        updateId: desktopUpdateIdSchema.optional(),
      })
    )
    .output(deviceSchema),
  list: oc.output(z.array(deviceSchema)),
  rename: oc.input(z.strictObject({ id: idSchema, name: nameSchema.max(100) })).output(deviceSchema),
  /** `CONFLICT` (`in_use`) while tasks are bound to the device; past runs keep `deviceId: null`. */
  remove: oc.input(byIdInput).output(removedOutput),
}
