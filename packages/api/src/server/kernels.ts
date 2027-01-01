import { oc } from '@orpc/contract'
import {
  browserKernelMilestoneSchema,
  browserKernelPlatformSchema,
  browserKernelBuildInfoSchema,
  browserKernelIdentitySchema,
  fingerprintGpuSchema,
} from '@solipaw/contracts'
import { z } from 'zod'

/** 后台“浏览器内核”里启用的一个版本；`platforms` 是有安装包的系统。 */
export const browserKernelVersionSchema = browserKernelIdentitySchema.safeExtend({
  platforms: z.array(browserKernelPlatformSchema),
})
export type BrowserKernelVersion = z.infer<typeof browserKernelVersionSchema>

/** 内置指纹浏览器内核的下载。服务器核对启用状态，客户端从 GitHub Releases 下载并校验。 */
const resolveKernel = oc
  .input(z.strictObject({ milestone: browserKernelMilestoneSchema, platform: browserKernelPlatformSchema }))
  .output(browserKernelBuildInfoSchema)

export const kernelsContract = {
  /** 能提供的内核版本，大版本从新到旧；只列启用的。 */
  list: oc.output(z.array(browserKernelVersionSchema)),
  /**
   * 某个已启用里程碑在指定平台上的当前构建。`NOT_FOUND`：发布记录未启用或没有该平台的构建；
   * `SERVICE_UNAVAILABLE`：发布服务不可用或清单损坏，稍后重试。
   */
  resolve: resolveKernel,
  /**
   * 所有内核共用的 GPU 目录，编辑器按设备筛选。保留已下线的型号供已保存的配置引用，不下发候选。
   */
  gpus: oc.output(z.array(fingerprintGpuSchema)),
}
