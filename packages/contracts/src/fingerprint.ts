import { z } from 'zod'

/**
 * 内置指纹浏览器（solibrowser）的配置：`env.json` 的严格子集，字段名与内核一致，省略即原生值。
 * 规范在 solibrowser 的 `versions/<版本>/config-spec.md`；这里只校验形状，平台相关的一致性由内核在保存时判定。
 * `schema_version`、`profile_id`、代理密码、`automation`、`feature_set` 不保存，启动时由 engine 写入。
 */
const language = z
  .string()
  .max(63)
  .refine((value) => {
    try {
      return Intl.getCanonicalLocales(value).length === 1
    } catch {
      return false
    }
  }, '语言代码无效')
const timezone = z
  .string()
  .max(128)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value })
      return true
    } catch {
      return false
    }
  }, '时区无效')
const unique = (values: readonly unknown[]) => new Set(values).size === values.length
/** 内核对自定义身份的要求：可打印 ASCII，限定长度。 */
const printable = (max: number, min = 1) =>
  z
    .string()
    .min(min)
    .max(max)
    .regex(/^[\x20-\x7e]*$/, '只能写英文字母、数字和符号')
const ipv4 = (value: string) =>
  /^\d{1,3}(\.\d{1,3}){3}$/.test(value) && value.split('.').every((part) => Number(part) <= 255)
const isPrivateIpv4 = (value: string) => {
  const [a, b] = value.split('.').map(Number) as [number, number]
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}
/** `content_blocking.hosts` 的一项：每段小写字母、数字或连字符，与内核的主机名检查一致。 */
const blockedHost = /^(?=.{1,253}$)[a-z0-9-]+(\.[a-z0-9-]+)*$/
/** `local_network.allow` 的一项：`localhost`、回环或私网 IP，可以带端口。公网地址和域名内核不接受。 */
const isLocalTarget = (value: string) => {
  const match = /^(localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:.]+\])(?::(\d{1,5}))?$/i.exec(value)
  if (!match) return false
  const [, host, port] = match as unknown as [string, string, string | undefined]
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return false
  return !ipv4(host) ? !/^\d/.test(host) : host.startsWith('127.') || isPrivateIpv4(host)
}
const label = z.string().trim().min(1).max(512)
const nameList = (max: number) => z.array(label).min(1).max(max)

/** 保存时配置已被别处改过。 */
export const fingerprintConflictMessage = '配置已在别处修改，请关闭后重新打开再编辑'
export const fingerprintSeedSchema = z.string().regex(/^[0-9a-f]{64}$/, '种子必须是 64 位十六进制')
export const fingerprintProxyServerSchema = z
  .string()
  .trim()
  .max(512)
  .refine((value) => {
    try {
      const url = new URL(value)
      // 端口按文本取：`URL` 会吞掉默认端口。代理没有端口几乎一定是漏填。
      const port = /:(\d{1,5})\/?$/.exec(value)?.[1]
      return (
        ['http:', 'https:', 'socks4:', 'socks5:'].includes(url.protocol) &&
        Boolean(url.hostname) &&
        !url.username &&
        !url.password &&
        url.pathname.replace('/', '') === '' &&
        !url.search &&
        !url.hash &&
        port !== undefined &&
        Number(port) >= 1 &&
        Number(port) <= 65535
      )
    } catch {
      return false
    }
  }, '请输入有效的代理地址，并填写端口')
const surfaceRules = (webgl: boolean) => {
  const names = z.array(label).max(64).optional()
  return z.strictObject({ require: names, deny: names }).refine(({ require = [], deny = [] }) => {
    const all = [...require, ...deny]
    return unique(webgl ? all.map((name) => name.toLowerCase()) : all)
  }, '指定的图形能力不能重复或同时要求和禁用').optional()
}
const extensions = surfaceRules(true)
const features = surfaceRules(false)
const surfaceIdentity = z.strictObject({
  mode: z.enum(['native', 'reduced', 'alias']),
  vendor_label: label.optional(),
  renderer_label: label.optional(),
})
const webglSurface = z.union([
  z.enum(['inherit', 'native']),
  z.strictObject({ identity: surfaceIdentity.optional(), extensions }),
])
const subgroupSize = z.literal([4, 8, 16, 32, 64, 128]).optional()
const webgpuIdentity = surfaceIdentity.extend({
  architecture_label: label.optional(),
  subgroup_min_size: subgroupSize,
  subgroup_max_size: subgroupSize,
}).refine(({ mode, subgroup_min_size: min, subgroup_max_size: max }) =>
  (min === undefined && max === undefined) || (mode === 'alias' && min !== undefined && max !== undefined && min <= max),
  'WebGPU 子组范围只用于别名，最小值和最大值须成对且有序')
// 两个内核共同的 JSON 整数上界包含 2^53。设备上限和阶段之间的约束由目标内核检查。
const gpuLimit = z.number().positive().max(2 ** 53).refine(Number.isInteger).optional()
const webgpuLimitFields = {
  maxTextureDimension1D: gpuLimit,
  maxTextureDimension3D: gpuLimit,
  maxTextureArrayLayers: gpuLimit,
  maxBindGroups: gpuLimit,
  maxBindGroupsPlusVertexBuffers: gpuLimit,
  maxBindingsPerBindGroup: gpuLimit,
  maxDynamicUniformBuffersPerPipelineLayout: gpuLimit,
  maxDynamicStorageBuffersPerPipelineLayout: gpuLimit,
  maxSampledTexturesPerShaderStage: gpuLimit,
  maxSamplersPerShaderStage: gpuLimit,
  maxStorageBuffersPerShaderStage: gpuLimit,
  maxStorageTexturesPerShaderStage: gpuLimit,
  maxUniformBuffersPerShaderStage: gpuLimit,
  maxUniformBufferBindingSize: gpuLimit,
  maxStorageBufferBindingSize: gpuLimit,
  maxVertexBuffers: gpuLimit,
  maxBufferSize: gpuLimit,
  maxVertexAttributes: gpuLimit,
  maxVertexBufferArrayStride: gpuLimit,
  maxInterStageShaderVariables: gpuLimit,
  maxColorAttachments: gpuLimit,
  maxColorAttachmentBytesPerSample: gpuLimit,
  maxComputeWorkgroupStorageSize: gpuLimit,
  maxComputeInvocationsPerWorkgroup: gpuLimit,
  maxComputeWorkgroupSizeX: gpuLimit,
  maxComputeWorkgroupSizeY: gpuLimit,
  maxComputeWorkgroupSizeZ: gpuLimit,
  maxComputeWorkgroupsPerDimension: gpuLimit,
  maxImmediateSize: gpuLimit,
  maxStorageBuffersInFragmentStage: gpuLimit,
  maxStorageBuffersInVertexStage: gpuLimit,
  maxStorageTexturesInFragmentStage: gpuLimit,
  maxStorageTexturesInVertexStage: gpuLimit,
}
export const chromiumWebgpuLimits = Object.keys(webgpuLimitFields)
/** Gecko 支持的上限。Gecko 的阶段别名在启动前合并。 */
export const sharedWebgpuLimitNames = [
  'maxBufferSize', 'maxStorageBufferBindingSize', 'maxStorageBuffersPerShaderStage',
  'maxStorageBuffersInFragmentStage', 'maxStorageBuffersInVertexStage',
]
const webgpuLimits = z.strictObject(webgpuLimitFields).refine((limits) => Object.values(limits).some((value) => value !== undefined), '至少填写一个 WebGPU 上限')
const webgpuSurface = z.union([
  z.enum(['inherit', 'native', 'unavailable']),
  z.strictObject({ identity: webgpuIdentity.optional(), features, limits: webgpuLimits.optional() }),
])

// Gecko exposes display labels separately from extension and feature policy.
const gpuLabel = printable(128).refine((s) => s === s.trim(), '首尾不能有空格')
const graphics = z.strictObject({
  mode: z.enum(['native', 'profile']).optional(),
  precision: z.literal('native').optional(),
  identity: z.union([
    z.strictObject({ mode: z.enum(['native', 'reduced']) }),
    z.strictObject({
      mode: z.literal('alias'),
      vendor_label: printable(128),
      renderer_label: printable(128),
      architecture_label: printable(128),
    }),
  ]).optional(),
  webgl: z
    .strictObject({
      max_texture_size: z.literal([4096, 8192, 16384]).optional(),
      max_vertex_attribs_webgl1: z.literal([8, 16]).optional(),
      antialias: z.literal([false, 'native']).optional(),
      renderer_info: z.literal([false, 'native']).optional(),
      metadata: z.strictObject({ vendor: gpuLabel, renderer: gpuLabel }).optional(),
      image: z.literal('seeded_v1').optional(),
      extensions,
    })
    .optional(),
  webgpu: z.strictObject({
    max_texture_dimension_2d: z.literal([8192, 16384]).optional(), features,
    metadata: z.union([
      z.literal('webgl'),
      z.strictObject({
        vendor: gpuLabel, description: gpuLabel, architecture: gpuLabel.optional(), device: gpuLabel.optional(),
      }),
    ]).optional(),
  }).optional(),
  surfaces: z
    .strictObject({
      webgl1: webglSurface.optional(),
      webgl2: webglSurface.optional(),
      /** `unavailable`：`requestAdapter()` 返回 null，和没有 WebGPU 的显卡相同。 */
      webgpu: webgpuSurface.optional(),
    })
    .optional(),
}).superRefine(({ webgl, webgpu, surfaces }, ctx) => {
  if (webgl?.image && webgl.antialias === false)
    ctx.addIssue({ code: 'custom', path: ['webgl', 'image'], message: 'WebGL 边缘采样需要多重采样' })
  if (webgl?.metadata && webgl.renderer_info === false)
    ctx.addIssue({ code: 'custom', path: ['webgl', 'metadata'], message: '隐藏渲染器时不能指定标签' })
  if (webgpu?.metadata === 'webgl' && !webgl?.metadata)
    ctx.addIssue({ code: 'custom', path: ['webgpu', 'metadata'], message: '请先设置 WebGL 标签' })
  if (webgpu?.metadata && surfaces?.webgpu === 'unavailable')
    ctx.addIssue({ code: 'custom', path: ['webgpu', 'metadata'], message: '禁用 WebGPU 时不能指定标签' })
})

/** API 级的 native 会重置公共策略，inherit 才表示没有独立覆盖。编辑器也用此判断选择 mode。 */
export function fingerprintGraphicsHasOverrides(g: z.infer<typeof graphics>): boolean {
  return Boolean(
    Object.values(g.surfaces ?? {}).some((v) => v !== undefined && v !== 'inherit') ||
    (g.identity && g.identity.mode !== 'native') || g.webgl?.max_texture_size || g.webgl?.max_vertex_attribs_webgl1 ||
    g.webgl?.metadata || g.webgl?.image || g.webgpu?.metadata ||
    g.webgl?.renderer_info === false || g.webgl?.antialias === false || g.webgpu?.max_texture_dimension_2d ||
    [g.webgl?.extensions, g.webgpu?.features].some((rules) => rules?.require?.length || rules?.deny?.length)
  )
}

/** 内核能隐藏的接口（`hide_apis`），Safari 都没有；`device_memory` 是 0.30.0 加的。 */
export const fingerprintHideApis = ['battery', 'bluetooth', 'device_memory', 'network_information', 'webkit_storage_quota'] as const

const fingerprintFields = {
  /** 省略时沿用内核桌面默认值，显式 desktop 在保存和启动时保留。 */
  form_factor: z.enum(['desktop', 'mobile']).optional(),
  /** 让这些接口在页面里真的不存在；只用于 iPhone 身份（Safari 都没有），Android 和桌面不写。 */
  hide_apis: z
    .array(z.enum(fingerprintHideApis))
    .min(1)
    .max(fingerprintHideApis.length)
    .refine((names) => new Set(names).size === names.length, '隐藏的接口不能重复')
    .optional(),
  hardware: z
    .strictObject({
      hardware_concurrency: z.number().int().min(1).max(256).optional(),
      device_memory_gib: z.literal([2, 4, 8, 16, 32]).optional(),
      /** Firefox 保留原生触点归并、隐私保护和触摸事件可见性。 */
      max_touch_points: z.number().int().min(0).max(32).optional(),
      /** 平台认证器（Touch ID、Windows Hello）是否存在；未签名的 macOS 构建 create() 会失败，由内核能力决定能不能写。 */
      platform_authenticator: z.boolean().optional(),
    })
    .optional(),
  user_agent: z
    .strictObject({
      version: z.string().regex(/^\d+\.0\.\d+\.\d+$/, '版本格式为 159.0.8154.59').optional(),
      platform_version: z.string().regex(/^\d+\.\d+\.\d+$/, '系统版本格式为 26.5.0').optional(),
      architecture: z.enum(['arm', 'x86']).optional(),
      bitness: z.literal('64').optional(),
      wow64: z.literal(false).optional(),
      brand: z.literal('Google Chrome').optional(),
      /** 声称别的系统：内核只查格式，页面读到的 UA、navigator.platform 和 UA-CH 都按这里写。 */
      custom: z
        .strictObject({
          string: printable(1024),
          navigator_platform: printable(64),
          app_version: printable(512).optional(),
          oscpu: printable(512).optional(),
          /** `none`：不发 UA-CH，也没有 `navigator.userAgentData`，Safari 就是这样（声称 iPhone 时用）。 */
          client_hints: z.literal('none').optional(),
          hints: z
            .strictObject({
              platform: printable(64).optional(),
              /** 空字符串是 Linux Chrome 报的值（声称 Linux 时写）。 */
              platform_version: z.string().regex(/^(\d+\.\d+\.\d+)?$/, '系统版本格式为 26.5.0').optional(),
              architecture: printable(64, 0).optional(),
              bitness: printable(64, 0).optional(),
              model: printable(64, 0).optional(),
              wow64: z.boolean().optional(),
              mobile: z.boolean().optional(),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),
  locale: z
    .strictObject({
      languages: z.array(language).min(1).max(10).refine(unique, '语言不能重复').optional(),
      timezone: timezone.optional(),
    })
    .optional(),
  geolocation: z
    .discriminatedUnion('mode', [
      z.strictObject({
        mode: z.literal('fixed'),
        latitude: z.number('请填写纬度').min(-90).max(90),
        longitude: z.number('请填写经度').min(-180).max(180),
        accuracy: z.number('请填写精度').positive().max(100000),
        permission: z.enum(['prompt', 'allow', 'block']).optional(),
      }),
      /** 不声明位置，只设站点的默认权限；`allow` 必须配固定坐标，否则任何网站都能读到真实位置。 */
      z.strictObject({ mode: z.literal('native'), permission: z.enum(['prompt', 'block']) }),
    ])
    .optional(),
  display: z
    .strictObject({
      width: z.number().int().min(320).max(16384).optional(),
      height: z.number().int().min(200).max(16384).optional(),
      avail_left: z.number().int().optional(),
      avail_top: z.number().int().optional(),
      avail_width: z.number().int().positive().optional(),
      avail_height: z.number().int().positive().optional(),
      /** 2.625、2.75、3.5 是 Android 手机常见的值；iPhone 是 2 和 3。 */
      device_scale_factor: z
        .literal([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 2.625, 2.75, 3, 3.5, 4])
        .optional(),
      color_depth: z.literal([24, 30]).optional(),
      color_gamut: z.enum(['srgb', 'p3']).optional(),
    })
    .optional(),
  fonts: z
    .strictObject({
      mode: z.enum(['native', 'generic_native_v1']),
      /** 写了 `rules` 会把通用字族固定下来，不再随语言变化；只写 `families` 时保持这个语言的默认，设备模板都是这样。 */
      rules: z
        .array(
          z.strictObject({
            generic: z.enum(['standard', 'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy']),
            script: z.string().regex(/^[A-Z][a-z]{3}$/, '脚本是 ISO 15924 四字母码，如 Zyyy'),
            family: label,
          })
        )
        .min(1)
        .max(128)
        .optional(),
      families: nameList(1024).optional(),
    })
    .refine(({ mode, rules, families }) => mode === 'native' || rules || families,
      { message: '字体需要规则或白名单', path: ['families'] })
    .refine(({ mode, rules, families }) => mode !== 'native' || (!rules && !families),
      '原生字体不能指定规则或白名单')
    .optional(),
  canvas: z
    .strictObject({
      mode: z.enum(['native', 'seeded', 'seeded_text_raster_v1']).optional(),
      path_antialias: z.literal([false, 'native']).optional(),
      coverage: z.literal('seeded_v1').optional(),
    })
    .refine((canvas) => canvas.mode !== undefined || canvas.path_antialias !== undefined || canvas.coverage !== undefined, 'Canvas 设置不能为空')
    .refine((canvas) => !canvas.coverage || canvas.path_antialias !== false, 'Canvas 边缘采样需要路径抗锯齿')
    .optional(),
  webgl_image: z
    .strictObject({
      mode: z.literal('seeded_v1'),
      /** WebGPU 计算输出的噪声；内核没有这一项时不能写。 */
      compute: z.literal('seeded_v1').optional(),
      /** WebGL 整数读回和变换反馈的噪声；内核没有这一项时不能写。 */
      integer: z.literal('seeded_v1').optional(),
    })
    .optional(),
  text_metrics: z.strictObject({
    mode: z.literal('seeded_v1').optional(),
    rect_precision: z.literal('seeded_v1').optional(),
  }).refine((value) => value.mode || value.rect_precision, '请选择文字度量或矩形精度').optional(),
  audio: z
    .strictObject({
      mode: z.literal('seeded_graph_v1').optional(),
      analysis: z.literal('seeded_input_v1').optional(),
      context: z
        .strictObject({
          sample_rate: z.literal([44100, 48000]).optional(),
          base_latency: z.number().positive().lt(1).optional(),
          max_channel_count: z.number().int().min(1).max(32).optional(),
        })
        .optional(),
    })
    .optional(),
  graphics: graphics
    .refine((g) => fingerprintGraphicsHasOverrides(g)
      ? g.mode === 'profile'
      : g.mode === 'native' || (!g.mode && !g.surfaces && g.precision === 'native'),
    '图形覆盖项需要 profile 模式，原生配置不能使用 profile')
    .optional(),
  media: z
    .strictObject({
      mode: z.enum(['native', 'seeded_ids']).optional(),
      limits: z
        .strictObject({
          audioinput: z.number().int().min(0).max(16).optional(),
          videoinput: z.number().int().min(0).max(16).optional(),
          audiooutput: z.number().int().min(0).max(16).optional(),
        })
        .optional(),
      /** 页面看到的确切数量，和 `limits` 互斥；大于 0 的类型要给足 `labels`。 */
      counts: z
        .strictObject({
          audioinput: z.number().int().min(0).max(16).optional(),
          videoinput: z.number().int().min(0).max(16).optional(),
          audiooutput: z.number().int().min(0).max(16).optional(),
        })
        .optional(),
      labels: z
        .strictObject({
          audioinput: nameList(16).optional(),
          videoinput: nameList(16).optional(),
          audiooutput: nameList(16).optional(),
        })
        .optional(),
    })
    .superRefine(({ counts, limits, labels }, ctx) => {
      if (!counts) return
      if (limits) ctx.addIssue({ code: 'custom', message: '媒体设备数量和数量上限不能同时设置' })
      for (const kind of ['audioinput', 'videoinput', 'audiooutput'] as const) {
        if ((counts[kind] ?? 0) > (labels?.[kind]?.length ?? 0))
          ctx.addIssue({ code: 'custom', path: ['labels', kind], message: '请为每台媒体设备提供名称' })
      }
    })
    .optional(),
  proxy: z
    .strictObject({
      server: fingerprintProxyServerSchema,
      username: z.string().min(1).max(255).optional(),
      /** 加密参数库里密码的引用：不可变，改密码换新 ID，已有快照继续可用。 */
      credentialId: z.uuid().optional(),
    })
    .optional(),
  webrtc: z
    .discriminatedUnion('mode', [
      z.strictObject({ mode: z.literal('native') }),
      z.strictObject({
        mode: z.literal('masked'),
        local_ip: z.string().refine((value) => ipv4(value) && isPrivateIpv4(value), '需要私网 IPv4'),
        /** 留空表示启动时取代理的出口 IP：轮换代理后掩码仍与出口一致。 */
        public_ip: z
          .string()
          .refine((value) => (ipv4(value) ? !isPrivateIpv4(value) : value.includes(':')), '需要公网 IP')
          .optional(),
      }),
      /** UDP 真实经 SOCKS5 代理发出，页面看到的就是代理出口；代理要支持 UDP ASSOCIATE。 */
      z.strictObject({ mode: z.literal('proxy_udp') }),
      z.strictObject({ mode: z.literal('block') }),
      z.strictObject({ mode: z.literal('disabled') }),
    ])
    .optional(),
  /** 省略时公网页面访问不到本机和内网（端口扫描保护），`native` 才放开。 */
  local_network: z
    .discriminatedUnion('mode', [
      z.strictObject({ mode: z.literal('native') }),
      z.strictObject({
        mode: z.literal('block'),
        allow: z
          .array(z.string())
          .min(1)
          .max(64)
          .superRefine((targets, ctx) => {
            const refused = targets.find((target) => !isLocalTarget(target))
            if (refused)
              ctx.addIssue({
                code: 'custom',
                message: `放行地址要写 localhost 或私网 IP，可以带端口：${refused}`,
              })
          })
          .optional(),
      }),
    ])
    .optional(),
  privacy: z
    .strictObject({ do_not_track: z.boolean().optional(), global_privacy_control: z.boolean().optional() })
    .refine((signals) => signals.do_not_track !== undefined || signals.global_privacy_control !== undefined,
      '请至少指定一项隐私信号')
    .optional(),
  /**
   * 网络服务里拒绝的请求，走代理的也拦得住：主机名连子域名一起拒绝，`images`、`media` 按请求目的拒绝图片、视频和音频。
   * 省略或都不写是原生。主机名只接受小写 ASCII（其他文字写 punycode）。
   */
  content_blocking: z
    .strictObject({
      hosts: z.array(z.string().regex(blockedHost, '主机名要写小写的 ASCII 域名，如 ads.example.com')).min(1).max(200).optional(),
      images: z.literal(true).optional(),
      media: z.literal(true).optional(),
    })
    .refine((value) => Object.keys(value).length > 0, '至少拦截一项')
    .optional(),
  /** 只有 `disabled`：去掉开发者工具窗口、快捷键、菜单项和查看源代码，自动化用的调试通道不受影响；省略是原生。 */
  developer_tools: z.strictObject({ mode: z.literal('disabled') }).optional(),
  tls: z
    .strictObject({
      mode: z.literal('custom'),
      version_min: z.enum(['1.2', '1.3']).optional(),
      version_max: z.enum(['1.2', '1.3']).optional(),
      ciphers13: z.array(z.number().int()).optional(),
      ciphers12: z.array(z.number().int()).optional(),
      groups: z.array(z.number().int()).optional(),
      key_shares: z.array(z.number().int()).optional(),
      signatures: z.array(z.number().int()).optional(),
      alpn: z.array(z.enum(['h2', 'http/1.1'])).optional(),
      extension_order: z.union([z.enum(['native', 'fixed']), z.array(z.number().int())]).optional(),
    })
    .optional(),
  http_headers: z
    .strictObject({
      accept: z
        .strictObject({
          mode: z.literal('custom_defaults'),
          rules: z.record(
            z.enum(['document', 'image', 'style', 'script', 'font', 'media', 'worker', 'fetch', 'other']),
            z.string().min(1).max(2048)
          ),
        })
        .optional(),
      accept_encoding: z
        .strictObject({
          mode: z.enum(['allowlist', 'identity']),
          encodings: z.array(z.enum(['gzip', 'deflate', 'br', 'zstd'])).max(4).optional(),
        })
        .optional(),
    })
    .optional(),
  network_info: z.strictObject({ effective_type: z.enum(['2g', '3g', '4g']) }).optional(),
  battery: z
    .strictObject({
      charging: z.boolean(),
      level: z.number().min(0).max(1),
      charging_time: z.number().int().nonnegative().optional(),
      discharging_time: z.number().int().nonnegative().optional(),
    })
    .optional(),
  speech: z
    .strictObject({
      voices: nameList(256).optional(),
      google: z.literal(true).optional(),
      list: z
        .array(z.strictObject({ name: label, lang: z.string().min(2).max(63), local: z.boolean().optional() }))
        .min(1)
        .max(256)
        .optional(),
    })
    .refine((speech) => Object.keys(speech).length === 1, { message: '语音只能选 voices、google、list 中的一种' })
    .optional(),
  storage: z.strictObject({ quota_gib: z.number().int().min(1).max(65536) }).optional(),
  keyboard: z.strictObject({ layout: z.literal('us') }).optional(),
  media_preferences: z
    .strictObject({
      color_scheme: z.enum(['light', 'dark']).optional(),
      contrast: z.enum(['no-preference', 'more', 'less']).optional(),
      reduced_motion: z.boolean().optional(),
      reduced_transparency: z.boolean().optional(),
    })
    .optional(),
}
/**
 * 内核平台：内核构建在哪个系统上，决定内核的一致性规则、本机上限和跨系统时要隐藏的能力。
 * 和配置声称的系统（`FingerprintOs`）是两回事：Mac 的内核可以声称 Windows，也可以声称 Android。
 * Linux 的内核是 x64 桌面构建（能力清单的 `target_platform` 是 `linux-x64-desktop`）。
 */
export const fingerprintPlatformSchema = z.enum(['macos', 'windows', 'linux'])
export type FingerprintPlatform = z.infer<typeof fingerprintPlatformSchema>
/** 设备系统：网页读到的系统，身份和设备都属于它。内核平台以外的系统（Android、iOS）只能声称。 */
export const fingerprintOses = ['macos', 'windows', 'linux', 'android', 'ios'] as const
export const fingerprintOsSchema = z.enum(fingerprintOses)
export type FingerprintOs = z.infer<typeof fingerprintOsSchema>
/** 形态由声称的系统决定：手机只做 Android 手机和 iPhone，不做平板。 */
export const fingerprintFormFactors = ['desktop', 'mobile'] as const
export const fingerprintFormFactorSchema = z.enum(fingerprintFormFactors)
export type FingerprintFormFactor = z.infer<typeof fingerprintFormFactorSchema>
const osFormFactors = {
  macos: 'desktop',
  windows: 'desktop',
  linux: 'desktop',
  android: 'mobile',
  ios: 'mobile',
} as const satisfies Record<FingerprintOs, FingerprintFormFactor>
export const fingerprintFormFactorOf = (os: FingerprintOs): FingerprintFormFactor => osFormFactors[os]
export const fingerprintOsesOf = (form: FingerprintFormFactor) =>
  fingerprintOses.filter((os) => osFormFactors[os] === form)
export type FingerprintDesktopOs = {
  [Os in FingerprintOs]: (typeof osFormFactors)[Os] extends 'desktop' ? Os : never
}[FingerprintOs]
export const fingerprintIsDesktopOs = (os: FingerprintOs): os is FingerprintDesktopOs =>
  osFormFactors[os] === 'desktop'

type Pairs = {
  display?: { width?: number; height?: number; avail_width?: number; avail_height?: number }
  user_agent?: Record<string, unknown> & { custom?: { client_hints?: string; hints?: Record<string, unknown> } }
  webrtc?: { mode: string }
  proxy?: { server: string; username?: string }
  webgl_image?: { mode?: string; compute?: string; integer?: string }
}
function checkPairs(config: Pairs, ctx: z.RefinementCtx) {
  const { display } = config
  if (display && Boolean(display.width) !== Boolean(display.height))
    ctx.addIssue({
      code: 'custom',
      path: ['display', display.width ? 'height' : 'width'],
      message: '请同时填写屏幕宽度和高度，或同时留空',
    })
  if (display?.avail_width && (!display.width || display.avail_width > display.width))
    ctx.addIssue({ code: 'custom', path: ['display', 'avail_width'], message: '可用区必须落在屏幕内' })
  if (display?.avail_height && (!display.height || display.avail_height > display.height))
    ctx.addIssue({ code: 'custom', path: ['display', 'avail_height'], message: '可用区必须落在屏幕内' })
  // 同一项 UA-CH 只能写在一处，否则内核以 config_user_agent_combination 拒绝。
  const custom = config.user_agent?.custom
  if (custom?.client_hints === 'none' && custom.hints)
    ctx.addIssue({ code: 'custom', path: ['user_agent', 'custom', 'hints'], message: '不发送 UA-CH 时不能写 hints' })
  const hints = custom?.hints ?? {}
  for (const name of ['platform_version', 'architecture', 'bitness', 'wow64'])
    if (hints[name] !== undefined && config.user_agent?.[name] !== undefined)
      ctx.addIssue({ code: 'custom', path: ['user_agent', name], message: '声称别的系统时，系统版本等信息只写在自定义身份里' })
  // SOCKS4 没有账号密码字段，内核见到账号以 config_proxy 拒绝。
  if (config.proxy?.server.startsWith('socks4:') && config.proxy.username)
    ctx.addIssue({ code: 'custom', path: ['proxy', 'username'], message: 'SOCKS4 代理不支持账号密码' })
  // 没有代理时的检查在配置一层（`fingerprintProfileSchema`）：代理也可以来自代理配置，启动时才知道是哪个。
  if (config.webrtc?.mode === 'proxy_udp' && config.proxy && !config.proxy.server.startsWith('socks5:'))
    ctx.addIssue({ code: 'custom', path: ['webrtc', 'mode'], message: 'WebRTC 代理 UDP 需要 SOCKS5 代理' })
}
/**
 * Chromium 的显式桌面 custom 仅用于同系统启动。默认桌面身份按原生写法存（`user_agent.platform_version`、`architecture` 等），
 * 和哪台电脑、哪个内核无关；启动时内核所在的系统和它一样就原样交给内核，不一样再换成自定义身份
 * （`fingerprintKernelConfig`）。手机没有原生内核，身份就是机型带来的自定义身份。
 */
function checkOs(config: Pairs & { os?: FingerprintOs; form_factor?: string }, ctx: z.RefinementCtx) {
  if (!config.os) return
  const mobile = osFormFactors[config.os] === 'mobile'
  const ua = config.user_agent
  if (!mobile && ua?.custom && (ua.custom.hints || Object.entries(ua).some(([key, value]) => key !== 'custom' && value !== undefined)))
    ctx.addIssue({ code: 'custom', path: ['user_agent', 'custom'], message: '桌面自定义身份不能同时填写 hints 或其他身份字段' })
  if (mobile && !config.user_agent?.custom)
    ctx.addIssue({ code: 'custom', path: ['user_agent', 'custom'], message: '手机的身份要从机型带入' })
  if (mobile !== (config.form_factor === 'mobile'))
    ctx.addIssue({ code: 'custom', path: ['form_factor'], message: '设备形态与系统不匹配' })
}
// Only the editor persists this reference. Graphics labels are materialized at save time
// so a later catalog import or a network outage cannot change an existing profile.
const gpuReference = {
  gpuId: z.string().min(1).max(100),
  platform: fingerprintPlatformSchema,
  engine: z.enum(['chromium', 'gecko']),
}
const browserVersion = z.string().max(40).regex(/^\d{1,4}(?:\.\d{1,10}){1,3}$/)
const gpuSelection = z.strictObject({
  ...gpuReference,
  version: browserVersion.optional(),
  webgl: z.enum(['hardware', 'sample']).optional(),
  webgpu: z.literal('sample').optional(),
}).refine((value) => (value.webgl === 'sample' || value.webgpu === 'sample') === Boolean(value.version),
  '实测样本须关联采集版本')

export const fingerprintConfigSchema = z
  .strictObject({
    seed: fingerprintSeedSchema,
    /**
     * 声称的系统，配置管理里保存的配置必填（`fingerprintSavedProfileSchema`），换电脑、换内核都不变。
     * 只有对话的默认指纹只存种子、没有它：启动时按这台电脑的内核展开（`createDefaultBrowserFingerprint`）。
     */
    os: fingerprintOsSchema.optional(),
    gpu_selection: gpuSelection.optional(),
    /** Firefox 桌面可显式指定。省略时沿用内核严格模式，Chromium 跨系统策略由 engine 决定。 */
    coherence: z.enum(['strict', 'off']).optional(),
    ...fingerprintFields,
  })
  .superRefine((config, ctx) => {
    checkPairs(config, ctx)
    checkOs(config, ctx)
    if (config.coherence !== undefined && (!config.os || !fingerprintIsDesktopOs(config.os)))
      ctx.addIssue({ code: 'custom', path: ['coherence'], message: '显式一致性策略需要指定桌面系统' })
    if (config.graphics?.identity?.mode === 'alias' && config.coherence !== 'off')
      ctx.addIssue({ code: 'custom', path: ['graphics', 'identity'], message: '公共显卡别名需要显式关闭一致性检查' })
  })
export type FingerprintConfig = z.infer<typeof fingerprintConfigSchema>
/** 设备模板的内容：不含每个环境自己的种子、代理和地区。 */
export const fingerprintDeviceSchema = z.strictObject(fingerprintFields).superRefine(checkPairs)
export type FingerprintDevice = z.infer<typeof fingerprintDeviceSchema>

/**
 * 用户可以加的启动参数。绑定快照随脚本导出和导入，参数会在这台电脑上执行，所以只放行影响页面表现的开关：
 * 名单外的开关能换子进程（`--renderer-cmd-prefix`）、写任意文件（`--log-file`）或关掉沙箱。
 * Playwright 自己传的开关（`--disable-features` 等）后写的会覆盖，也不放行。
 */
const launchSwitches = new Set([
  '--autoplay-policy',
  '--blink-settings',
  '--disable-notifications',
  '--mute-audio',
  '--no-pings',
  '--start-maximized',
  '--test-type',
])
export const profileBadgeSwitches = {
  label: '--solibrowser-profile-label',
  dock: '--solibrowser-dock-badge',
  color: '--solibrowser-badge-color',
} as const
const badgeNames = new Set<string>(Object.values(profileBadgeSwitches))
export const isProfileBadgeArg = (arg: string) => badgeNames.has(arg.split('=', 1)[0]!)

function badgeProblem(name: string, value: string) {
  if (name === profileBadgeSwitches.color)
    return /^(?:#?[0-9a-fA-F]{6}|plain|text|none)$/.test(value) ? undefined : '标识颜色请填六位十六进制颜色、plain、text 或 none'
  const max = name === profileBadgeSwitches.label ? 32 : 8
  if (!value.trim() || Array.from(value).length > max || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(value))
    return `环境标识请填 1–${max} 个字符，不能包含换行或控制字符`
}

export const fingerprintLaunchArgsSchema = z
  .array(z.string().max(512))
  .max(32)
  .superRefine((args, ctx) => {
    const badges = new Set<string>()
    let flashSeen = false
    for (const arg of args) {
      const name = arg.split('=', 1)[0]!
      if (launchSwitches.has(name)) continue
      if (badgeNames.has(name)) {
        const message = badges.has(name) ? `${name} 只能设置一次` : badgeProblem(name, arg.slice(name.length + 1))
        if (message) ctx.addIssue({ code: 'custom', message })
        badges.add(name)
        continue
      }
      if (name !== '--solibrowser-flash') {
        ctx.addIssue({ code: 'custom', message: `不支持这个启动参数：${arg}` })
        return
      }
      if (flashSeen) {
        ctx.addIssue({ code: 'custom', message: '--solibrowser-flash 只能设置一次' })
        return
      }
      flashSeen = true
      const value = arg.slice(name.length + 1)
      if (value === 'on' || value === 'off') continue
      const modules = value.split(',')
      if (new Set(modules).size !== modules.length || modules.some((item) => !['omnibox', 'spare', 'glic'].includes(item))) {
        ctx.addIssue({ code: 'custom', message: '--solibrowser-flash 请填 on、off，或用英文逗号列出要精简的模块（omnibox、spare、glic），不能重复' })
        return
      }
    }
  })
/** 默认追加的启动参数：新建的配置写进 `launchArgs`，默认指纹启动时也加上。静音；`--test-type` 隐藏不受支持标记等信息栏（引擎启动时本来也带）。 */
export const fingerprintDefaultLaunchArgs: readonly string[] = ['--mute-audio', '--test-type']

/**
 * 内核仓库的模板池：`desktop` 是桌面的默认池（实测，或同一台机器换显示器），`mobile` 是手机真机；
 * `laptop`、`all-in-one` 按公开规格推导、媒体设备和真机不符，`unverified` 还没核实，都不进随机池。
 */
export const fingerprintTemplatePools = ['desktop', 'laptop', 'all-in-one', 'unverified', 'mobile'] as const
export const fingerprintTemplateSchema = z.strictObject({
  id: z.string().min(1).max(100),
  /** 模板是哪个系统的真机（设备系统，不是内核平台）。 */
  platform: fingerprintOsSchema,
  pool: z.enum(fingerprintTemplatePools),
  provenance: z.string().min(1).max(100),
  knownMismatch: z.array(z.string().max(500)),
  device: fingerprintDeviceSchema,
  /** 取值随机的字段：点分路径 → 候选值。 */
  variants: z.record(z.string(), z.array(z.number())),
})
export type FingerprintTemplate = z.infer<typeof fingerprintTemplateSchema>
/** 生成设备用的模板：这个系统、这个形态默认池里的（桌面系统取 `desktop` 池，手机取 `mobile` 池）。 */
export const fingerprintDevicePool = (templates: readonly FingerprintTemplate[], os: FingerprintOs) =>
  templates.filter((template) => template.platform === os && template.pool === osFormFactors[os])
/** GPU 的 WebGL 字符串属于哪个系统：内核有构建的 macOS、Windows、Linux，以及手机配置用的 Android（iOS 在手机配置上线时加）。 */
export const fingerprintGpuPlatforms = ['macos', 'windows', 'linux', 'android'] as const
export const fingerprintGpuPlatformSchema = z.enum(fingerprintGpuPlatforms)
export type FingerprintGpuPlatform = z.infer<typeof fingerprintGpuPlatformSchema>
/** 形态：决定笔记本要不要配电池（`pairing.segments`）。 */
export const fingerprintGpuSegments = ['desktop', 'laptop', 'integrated', 'apu', 'workstation', 'both', 'mobile'] as const
/** 性能档：决定整机常见的核数和内存（`pairing.tiers`）；Apple 芯片和手机各自一档，不走搭配规则。 */
export const fingerprintGpuTiers = ['entry', 'mid', 'high', 'workstation', 'integrated', 'apple', 'mobile'] as const
/** `measured` 真机读到、`observed` 公开库里出现过、`derived` 按已验证的格式生成、`documented` 只有厂商命名规则。 */
export const fingerprintGpuEvidences = ['measured', 'observed', 'derived', 'documented'] as const
/**
 * `active` 可以选用；`retired` 不再供选择，但已保存的配置引用的是它的 WebGL 字符串，
 * 所以仍随目录下发，让旧配置能解析、能通过声称别的系统时的检查。
 */
export const fingerprintGpuStatuses = ['active', 'retired'] as const
const observedLabel = z.string().max(512).regex(/^[^\p{Cc}]*$/u)
const observedNames = z.array(z.string().min(1).max(128)).max(512)
const observedLimits = z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,99}$/), z.number().nonnegative())
  .refine((limits) => Object.keys(limits).length <= 256)
const observedWebgl = z.strictObject({
  vendor: observedLabel, renderer: observedLabel,
  unmaskedVendor: observedLabel.nullable(), unmaskedRenderer: observedLabel.nullable(),
  extensions: observedNames, limits: observedLimits,
})
/** null means an unavailable API/adapter. Empty strings are real exposed values. */
export const fingerprintGpuSampleSchema = z.strictObject({
  ...gpuReference,
  version: browserVersion,
  osVersion: observedLabel.min(1).max(100),
  backend: z.enum(['metal', 'd3d11', 'd3d12', 'opengl', 'vulkan', 'unknown']),
  capturedAt: z.iso.datetime(),
  source: z.literal('measured'),
  webgl1: observedWebgl.nullable(),
  webgl2: observedWebgl.nullable(),
  webgpu: z.strictObject({
    vendor: observedLabel, architecture: observedLabel, device: observedLabel, description: observedLabel,
    features: observedNames, limits: observedLimits,
  }).nullable(),
}).refine((sample) => Boolean(sample.webgl1 || sample.webgl2 || sample.webgpu), '没有可用的图形读数')
export type FingerprintGpuSample = z.infer<typeof fingerprintGpuSampleSchema>
export const fingerprintGpuSchema = z.strictObject({
  samples: z.array(fingerprintGpuSampleSchema).optional(),
  id: z.string().min(1).max(100),
  /** 这条 WebGL 字符串属于哪个系统（Windows 是 Direct3D11，macOS 是 Metal，Linux 是 OpenGL）。 */
  platform: fingerprintGpuPlatformSchema,
  name: z.string().min(1).max(200),
  vendor: z.string().min(1).max(100),
  segment: z.enum(fingerprintGpuSegments),
  family: z.string().max(200),
  architecture: z.string().max(100),
  /** 性能档，决定整机常见的核数和内存（`pairing.tiers`）。 */
  tier: z.enum(fingerprintGpuTiers),
  evidence: z.enum(fingerprintGpuEvidences),
  status: z.enum(fingerprintGpuStatuses),
  year: z.number().int().optional(),
  /** Steam 硬件调查的份额（%），随机选型的权重；没有份额的型号不进随机池。 */
  share: z.number().nonnegative().optional(),
  webgl: z.strictObject({ vendor: label, renderer: label }),
  webgpu: z.strictObject({ vendor: label, architecture: label }).optional(),
  /** Apple 芯片的整机配置：核数和内存（`navigator.deviceMemory` 的口径）只有固定的几种，选了芯片就限定了 CPU 和内存。 */
  chip: z
    .strictObject({
      cores: z.array(z.number().int().positive()).min(1),
      memoryGib: z.array(z.number().positive()).min(1),
    })
    .optional(),
}).refine((gpu) => gpu.samples?.every((item) => item.gpuId === gpu.id && item.platform === gpu.platform) ?? true,
  '实测样本与显卡或系统不匹配')
export type FingerprintGpu = z.infer<typeof fingerprintGpuSchema>
/** 后台入库用的 GPU 字段（候选阶段可以缺 WebGL 字符串）；校验只用这几项。 */
export type FingerprintGpuDraft = Pick<FingerprintGpu, 'platform' | 'chip'> & {
  webglVendor?: string | null
  webglRenderer?: string | null
  webgpuVendor?: string | null
  webgpuArchitecture?: string | null
}
const printableAscii = /^[\x20-\x7e]+$/
/**
 * 启用一条 GPU 之前的格式检查，规则来自内核（solibrowser 的 `fingerprint_platform.h`，目录的 `platform_rules`）：
 * 内核只查标签的格式，不会比对型号是否存在，所以这里挡不住一个格式正确的假型号，来源要靠 `evidence` 和人工审核。
 * 返回第一条问题，没有问题返回 undefined。
 */
export function fingerprintGpuProblem(gpu: FingerprintGpuDraft): string | undefined {
  const { webglVendor: vendor, webglRenderer: renderer, webgpuVendor, webgpuArchitecture } = gpu
  if (!vendor || !renderer) return '启用前要填 WebGL 厂商和渲染器'
  if (!printableAscii.test(vendor) || !printableAscii.test(renderer)) return 'WebGL 标签只能是可打印的 ASCII 字符'
  if (!webgpuVendor !== !webgpuArchitecture) return 'WebGPU 的厂商和架构要一起填，或者都不填'
  if (gpu.platform === 'windows') {
    const token = /^Google Inc\. \((.+)\)$/.exec(vendor)?.[1]
    if (!token) return 'Windows 的 WebGL 厂商格式是 Google Inc. (厂商)'
    if (!renderer.startsWith(`ANGLE (${token}, `) || !renderer.includes(' Direct3D11 ') || !renderer.endsWith(', D3D11)'))
      return 'Windows 的渲染器格式是 ANGLE (厂商, 型号 (0x设备号) Direct3D11 vs_5_0 ps_5_0, D3D11)，厂商要和上面一致'
    if (!/\(0x[0-9A-Fa-f]{8}\)/.test(renderer)) return 'Windows 的渲染器字符串要带 8 位设备号，如 (0x00001C81)'
  } else if (gpu.platform === 'linux') {
    // 内核的 IsLinuxWebglIdentity：渲染器里括号内第一段是同一个厂商，后面是 OpenGL 后端（`, OpenGL ` 或 `, OpenGL ES `）
    // 或 Vulkan 后端。Mesa 的型号段去掉了逗号、过长时截断成 `...`，要原样抄真机读到的值。
    const token = /^Google Inc\. \((.+)\)$/.exec(vendor)?.[1]
    if (!token) return 'Linux 的 WebGL 厂商格式是 Google Inc. (厂商)'
    const head = `ANGLE (${token}, `
    const rest = renderer.startsWith(head) && renderer.endsWith(')') ? renderer.slice(head.length) : undefined
    if (rest === undefined || !(rest.startsWith('Vulkan ') || rest.includes(', OpenGL ')))
      return 'Linux 的渲染器格式是 ANGLE (厂商, 型号, OpenGL 版本)，厂商要和上面一致'
  } else if (gpu.platform === 'macos') {
    // 内核 macOS 的 WebGL 格式：厂商是 Apple、Intel 或 AMD，渲染器是 `ANGLE (同一厂商, ANGLE Metal Renderer: 设备名, Unspecified Version)`，
    // WebGPU 的厂商小写、与 WebGL 一致，架构属于该厂商（Apple `metal-`，Intel `gen-`/`xe-`，AMD `gcn-`/`rdna-`）。
    const token = /^Google Inc\. \((Apple|Intel|AMD)\)$/.exec(vendor)?.[1]
    if (!token) return 'macOS 的 WebGL 厂商是 Google Inc. (Apple)、(Intel) 或 (AMD)'
    if (!renderer.startsWith(`ANGLE (${token}, ANGLE Metal Renderer: `) || !renderer.endsWith(', Unspecified Version)'))
      return 'macOS 的渲染器格式是 ANGLE (厂商, ANGLE Metal Renderer: 设备名, Unspecified Version)，厂商要和上面一致'
    if (token === 'Apple') {
      if (!renderer.startsWith('ANGLE (Apple, ANGLE Metal Renderer: Apple ')) return 'Apple 芯片的设备名以 Apple 开头'
      if (webgpuVendor !== 'apple' || !webgpuArchitecture?.startsWith('metal-'))
        return 'macOS 的 WebGPU 厂商是 apple，架构以 metal- 开头'
      if (!gpu.chip) return 'Apple 芯片要填整机的核数和内存配置'
    } else if (webgpuVendor) {
      if (webgpuVendor !== token.toLowerCase()) return 'WebGPU 的厂商要和 WebGL 的厂商一致（小写）'
      const prefixes = token === 'Intel' ? ['gen-', 'xe-'] : ['gcn-', 'rdna-']
      if (!prefixes.some((prefix) => webgpuArchitecture?.startsWith(prefix)))
        return `${token} 的 WebGPU 架构以 ${prefixes.join(' 或 ')} 开头`
    }
  }
  return undefined
}
/** Intel Mac 的显卡：macOS 的型号里厂商不是 Apple 的（Intel 核显、AMD Radeon Pro）。它们要 `x86` 的 UA-CH 架构。 */
export const fingerprintGpuIsIntelMac = (gpu: Pick<FingerprintGpu, 'platform' | 'vendor'>) =>
  gpu.platform === 'macos' && gpu.vendor !== 'Apple'
/**
 * 这块 GPU 在这个内核上能不能选。Intel Mac 的字符串只有 macOS x64 构建的内核接受（Apple 芯片构建的 strict 会拒绝）；
 * 声称 macOS 的别的系统的内核不查一致性（`coherence: off`），都能选。别的 GPU 不受限制。
 */
export const fingerprintGpuUsable = (gpu: Pick<FingerprintGpu, 'platform' | 'vendor'>, kernel: Pick<FingerprintKernel, 'platform' | 'arch'>) =>
  !fingerprintGpuIsIntelMac(gpu) || kernel.platform !== 'macos' || kernel.arch === 'x64'
/** 整机搭配的经验规则（solibrowser 目录的 `pairing_rules`，不是人群测量）。 */
const fingerprintPairingSchema = z.strictObject({
  /** 性能档 → 常见的逻辑处理器数和内存（GB）。 */
  tiers: z.record(
    z.string(),
    z.strictObject({ cores: z.array(z.number().int().positive()), memoryGib: z.array(z.number().positive()) })
  ),
  /** 形态 → 电池：`native` 台式机不配置，`configured` 笔记本要写，`either` 都可以。 */
  segments: z.record(z.string(), z.strictObject({ battery: z.enum(['native', 'configured', 'either']) })),
})
export type FingerprintPairing = z.infer<typeof fingerprintPairingSchema>
/** 在 `build` 的内核上声称 `gpu` 系统的显卡时，要隐藏的这台电脑后端多出来的扩展和特性。 */
const fingerprintCrossPlatformSchema = z.strictObject({
  build: fingerprintPlatformSchema,
  gpu: fingerprintPlatformSchema,
  webglExtensions: z.array(z.string().min(1).max(100)),
  webgpuFeatures: z.array(z.string().min(1).max(100)),
  /** Gecko 按 API 版本分别求差的扩展集（公共列表只收两版本共有的名，不能混用）。 */
  webgl1Extensions: z.array(z.string().min(1).max(100)).optional(),
  webgl2Extensions: z.array(z.string().min(1).max(100)).optional(),
})
/** Gecko 目录文件（catalog/f162.json）：只有跨系统规则，模板仍由代码合成。 */
export const fingerprintCrossPlatformFileSchema = z.strictObject({
  crossPlatform: z.array(fingerprintCrossPlatformSchema),
})
/**
 * 版本化的设备目录，由 solibrowser 投影到 `packages/engine/catalog/`。包含各个系统的设备模板，由调用方按声称的系统选。
 * GPU 不在这里：它们存在 Cloud 的数据库里（`fingerprint-gpus`），由 core 读取后并入 `FingerprintCatalog`。
 */
export const fingerprintCatalogDataSchema = z.strictObject({
  moltskin: z.strictObject({
    revision: z.string().regex(/^[a-f0-9]{40}$/),
    fonts: z.record(fingerprintPlatformSchema, z.strictObject({
      core: z.array(z.string()), optional: z.record(z.string(), z.number().int().nonnegative()),
    })),
    gpus: z.array(z.strictObject({
      name: label, platform: fingerprintOsSchema, vendor: label, renderer: label,
      brand: label, architecture: label, profile: z.string().optional(),
      limits: z.record(z.string(), z.number().positive()).optional(),
    })),
    profiles: z.record(z.string(), z.strictObject({
      params: z.record(z.string(), z.number()), extensions: z.array(z.string()),
    })),
    devices: z.array(z.strictObject({
      label: z.string(), platform: fingerprintOsSchema, gpu: z.string(), memory: z.array(z.number().positive()),
      variants: z.array(z.tuple([z.number().int().positive(), z.string(), z.string()])),
    })),
  }).optional(),
  gpuMeasurements: z.array(z.strictObject({
    renderer: z.string(), version: z.string(), subgroup: z.tuple([z.number(), z.number()]),
    limits: webgpuLimits,
  })).optional(),
  milestone: z.string().regex(/^[mf]\d+$/),
  templates: z.array(fingerprintTemplateSchema).min(1),
  pairing: fingerprintPairingSchema,
  crossPlatform: z.array(fingerprintCrossPlatformSchema),
  /**
   * 网页接口在各系统的 Chrome 上默认有没有（Blink 运行时开关名 → 系统 → 有无），只列各系统不一样的。
   * 声称别的系统时关掉这台电脑多出来的（`fingerprintClaimSwitches`）。旧客户端发给页面的目录里没有。
   */
  platformFeatures: z.record(z.string(), z.record(z.enum(['android', 'linux', 'macos', 'windows']), z.boolean())).optional(),
})
/** 当前内核实际支持什么：取自 `--fingerprint-describe`，已按平台的一致性规则收窄。 */
const chromiumKernelSchema = z.strictObject({
  engine: z.literal('chromium').optional(),
  platform: fingerprintPlatformSchema,
  /** 内核的构建架构，取自能力清单的 `target_platform`（`macos-x64`）；旧客户端没有这一项。 */
  arch: z.enum(['arm64', 'x64']).optional(),
  chromiumVersion: z.string().min(1).max(40),
  revision: z.string().min(1).max(40),
  /** 已去掉超过这台电脑的值；各系统真机的下限见 `fingerprintMemoryOptions`。 */
  deviceMemoryGib: z.array(z.number()),
  /** 这台电脑的逻辑处理器数，内核不接受更大的值。 */
  maxHardwareConcurrency: z.number().int().positive(),
  /** 内核接受的全部取值；各系统真机会报的见 `fingerprintScaleFactors`。 */
  deviceScaleFactors: z.array(z.number()),
  colorDepths: z.array(z.number()),
  /** 内核能力清单里有没有这些字段；没有的字段写进配置会被内核拒绝，模板套用时要去掉。 */
  webglCompute: z.boolean(),
  webglInteger: z.boolean(),
  platformAuthenticator: z.boolean(),
  /** 内核支持的 WebRTC 模式。 */
  webrtcModes: z.array(z.string().min(1).max(40)),
  /** 地理位置的默认权限（禁止、始终允许）。 */
  geolocationPermission: z.boolean(),
  /** `graphics.surfaces.webgpu` 可以写 `unavailable`。 */
  webgpuUnavailable: z.boolean(),
  rectPrecision: z.boolean().optional(),
  profileBadge: z.boolean().optional(),
  graphicsCaps: z.strictObject({
    textures: z.array(z.number()), attributes: z.array(z.number()),
    dimensions: z.array(z.number()), limits: z.array(z.string()),
  }).optional(),
  doNotTrack: z.boolean(),
  localNetwork: z.boolean(),
  /** 能拦截主机、图片和媒体（`content_blocking`）、能关闭开发者工具（`developer_tools`）；0.28.0 之前的内核没有。 */
  contentBlocking: z.boolean(),
  developerTools: z.boolean(),
  /** `tls` 可以写 `custom`。 */
  tlsCustom: z.boolean(),
  /**
   * 内核能原生模拟的形态。旧内核的能力清单没有这一项，旧客户端发给页面的目录里也没有，
   * 都按只有桌面处理（`fingerprintKernelFormFactors`）。
   */
  formFactors: z.array(fingerprintFormFactorSchema).optional(),
  /** 声称 iPhone 要的两项：不发 UA-CH（`user_agent.custom.client_hints: none`）和能隐藏的接口（`hide_apis`）；旧内核没有。 */
  clientHintsNone: z.boolean().optional(),
  hideApis: z.array(z.enum(fingerprintHideApis)).optional(),
  /** 自定义身份能写空的系统版本（`user_agent.custom_platform_version`，0.30.0）：任何内核都能声称 Linux。 */
  customEmptyPlatformVersion: z.boolean().optional(),
})
/** Gecko 不具备 Chromium 版本，空字符串使共用目录中该字段始终为字符串。 */
export const fingerprintKernelSchema = z.union([
  chromiumKernelSchema,
  chromiumKernelSchema.extend({
    engine: z.literal('gecko'),
    chromiumVersion: z.literal(''),
    firefoxVersion: z.string().min(1).max(40),
    supportedFields: z.array(z.string().min(1)),
    maxTouchPoints: z.boolean().optional(),
    disablePlatformAuthenticator: z.boolean().optional(),
    localNetworkAllow: z.boolean().optional(),
    globalPrivacyControl: z.boolean().optional(),
    fontRules: z.boolean().optional(),
    fontRuleGenerics: z.array(z.string()).optional(),
    fontRuleScripts: z.array(z.string()).optional(),
    fontFamilyLimit: z.number().int().positive().optional(),
    speechLanguageMaxLength: z.number().int().positive().optional(),
    canvasPathAntialias: z.boolean().optional(),
    canvasCoverage: z.boolean().optional(),
    webglSamples: z.boolean().optional(),
    webglMetadata: z.boolean().optional(),
    webgpuMetadata: z.boolean().optional(),
    webglAntialias: z.boolean().optional(),
    webgpuSharedStageLimit: z.boolean().optional(),
    speechList: z.boolean().optional(),
  }),
])
export type FingerprintKernel = z.infer<typeof fingerprintKernelSchema>
/** Saved profiles may move between kernels. The installed build determines which caps can run. */
export function chromiumGraphicsProblem(config: FingerprintConfig, kernel: FingerprintKernel) {
  if (kernel.engine === 'gecko' || !config.graphics) return
  const { webgl, webgpu, surfaces } = config.graphics
  const caps = kernel.graphicsCaps
  const checks = [
    ['webgl.max_texture_size', webgl?.max_texture_size, caps?.textures ?? []],
    ['webgl.max_vertex_attribs_webgl1', webgl?.max_vertex_attribs_webgl1, caps?.attributes ?? []],
    ['webgpu.max_texture_dimension_2d', webgpu?.max_texture_dimension_2d, caps?.dimensions ?? []],
  ] as const
  for (const [field, value, options] of checks) {
    if (value !== undefined && !options.includes(value))
      return { path: 'graphics.' + field, message: `当前内核不支持 ${field} 的值 ${value}` }
  }
  const surface = surfaces?.webgpu
  if (surface === 'unavailable' && !kernel.webgpuUnavailable)
    return { path: 'graphics.surfaces.webgpu', message: '当前内核不支持禁用 WebGPU' }
  if (typeof surface !== 'object') return
  const supported = caps?.limits ?? []
  for (const key of Object.keys(surface.limits ?? {})) {
    if (!supported.includes(key))
      return { path: 'graphics.surfaces.webgpu.limits.' + key, message: `当前内核不支持 WebGPU 上限 ${key}` }
  }
}

/** 新建环境与 Firefox 默认模板共用。读取已有配置时不得补写。 */
export function firefoxRenderingDefaults(kernel: FingerprintKernel): Partial<FingerprintConfig> {
  if (kernel.engine !== 'gecko') return {}
  return {
    ...(kernel.canvasCoverage && { canvas: { mode: 'seeded_text_raster_v1', coverage: 'seeded_v1' } }),
    ...(kernel.webglSamples && { graphics: { mode: 'profile', webgl: { image: 'seeded_v1' } } }),
  }
}

/**
 * Firefox 162 实际暴露的非掩蔽 WebGL 字符串。Apple 芯片经原生 sanitizer 全归并为同一个
 * 粗粒度 Metal 标签；其他桌面系统用目录里完整的 ANGLE 厂商/渲染器对，不能用裸型号。
 */
export function firefoxGpuLabels(gpu: FingerprintGpu) {
  if (gpu.platform === 'macos' && gpu.vendor === 'Apple')
    return { vendor: gpu.webgl.vendor, renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1), or similar' }
  return { vendor: gpu.webgl.vendor, renderer: gpu.webgl.renderer }
}

export function firefoxDesktopTargets(kernel: FingerprintKernel): boolean {
  return kernel.engine === 'gecko' && kernel.revision === 'f162' && kernel.supportedFields.includes('user_agent')
}

/** Prefer the exact release. A more recent observation only wins within the same match class. */
export function fingerprintGpuSampleFor(gpu: FingerprintGpu, kernel: FingerprintKernel) {
  const engine = kernel.engine === 'gecko' ? 'gecko' : 'chromium'
  const version = kernel.engine === 'gecko' ? kernel.firefoxVersion : kernel.chromiumVersion
  return gpu.samples?.filter((sample) => sample.gpuId === gpu.id && sample.platform === gpu.platform &&
    sample.engine === engine && sample.version.split('.')[0] === version.split('.')[0])
    .sort((a, b) => Number(b.version === version) - Number(a.version === version) ||
      Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0]
}

/** Gecko exposes one unmasked identity for both WebGL versions. Never use a masked string in its place. */
export function firefoxSampleWebgl(sample: FingerprintGpuSample) {
  const { webgl1: a, webgl2: b } = sample
  if (sample.engine !== 'gecko' || !a || !b || a.unmaskedVendor !== b.unmaskedVendor ||
      a.unmaskedRenderer !== b.unmaskedRenderer) return undefined
  const vendor = gpuLabel.safeParse(a.unmaskedVendor)
  const renderer = gpuLabel.safeParse(a.unmaskedRenderer)
  if (vendor.success && renderer.success) return { vendor: vendor.data, renderer: renderer.data }
}

export function firefoxSampleWebgpu(sample: FingerprintGpuSample) {
  const gpu = sample.webgpu
  if (sample.engine !== 'gecko' || !gpu || !gpuLabel.safeParse(gpu.vendor).success ||
      !gpuLabel.safeParse(gpu.description).success || (gpu.architecture && !gpuLabel.safeParse(gpu.architecture).success) ||
      (gpu.device && !gpuLabel.safeParse(gpu.device).success)) return undefined
  return { vendor: gpu.vendor, description: gpu.description,
    ...(gpu.architecture && { architecture: gpu.architecture }), ...(gpu.device && { device: gpu.device }) }
}

export const fingerprintKernelFormFactors = (
  kernel: Pick<FingerprintKernel, 'formFactors'>
): readonly FingerprintFormFactor[] => kernel.formFactors ?? ['desktop']
/** 内核所在系统的设备模板、搭配规则和能力：`engine` 从内核和随包的目录读出，不含 GPU。 */
export type FingerprintDeviceCatalog = z.infer<typeof fingerprintCatalogDataSchema> & {
  kernel: FingerprintKernel
}
/** 编辑器和启动用的目录：设备目录加上数据库里的 GPU（含已下线、仍被旧配置引用的）。 */
export type FingerprintCatalog = FingerprintDeviceCatalog & { gpus: readonly FingerprintGpu[] }
/** 保留服务端的实测、下线状态和 ID。补充的参考条目没有实测样本或市场份额。 */
export function withCatalogGpus(device: FingerprintDeviceCatalog, entries: readonly FingerprintGpu[]): FingerprintCatalog {
  const source = device.moltskin
  if (!source) return { ...device, gpus: entries }
  const gpus = [...entries]
  for (const row of source.gpus) {
    const { platform, brand, name, architecture } = row
    if (platform === 'ios' || gpus.some((gpu) => gpu.platform === platform && gpu.webgl.renderer === row.renderer)) continue
    const variants = source.devices.filter((item) => item.gpu === name)
    const apple = platform === 'macos'
    const mobile = platform === 'android'
    const integrated = brand === 'intel' || name.includes('780M')
    gpus.push({
      id: 'moltskin-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      platform, name, architecture, family: row.profile ?? brand,
      vendor: ({ apple: 'Apple', intel: 'Intel', nvidia: 'NVIDIA', amd: 'AMD' } as Record<string, string>)[brand] ?? row.vendor,
      tier: apple ? 'apple' : mobile ? 'mobile' : integrated ? 'integrated' : 'mid',
      segment: apple ? 'both' : mobile ? 'mobile' : integrated ? 'integrated' : 'desktop',
      evidence: 'derived', status: 'active',
      webgl: { vendor: row.vendor, renderer: row.renderer }, webgpu: { vendor: brand, architecture },
      ...(apple && { chip: {
        cores: [...new Set(variants.flatMap((item) => item.variants.map(([cores]) => cores)))],
        memoryGib: [...new Set(variants.flatMap((item) => item.memory))],
      } }),
    })
  }
  return { ...device, gpus }
}
export const fingerprintProxyExitSchema = z.strictObject({
  ip: z.string().min(1).max(64),
  country: z.string().length(2),
  timezone,
  latitude: z.number(),
  longitude: z.number(),
  languages: z.array(language).min(1),
})
export type FingerprintProxyExit = z.infer<typeof fingerprintProxyExitSchema>
/** 上次查到的出口和查询时间（毫秒）：配置列表里显示，编辑器里用来预览跟随 IP 的地区。 */
export const fingerprintProxyExitRecordSchema = fingerprintProxyExitSchema.extend({ checkedAt: z.number().int() })
export type FingerprintProxyExitRecord = z.infer<typeof fingerprintProxyExitRecordSchema>
/** 出口按代理地址和账号记（住宅代理常把地区写在账号里）；不用代理时是这台电脑自己的出口。 */
export function fingerprintProxyExitKey(proxy?: { server: string; username?: string | undefined }): string {
  return proxy ? `${proxy.server}#${proxy.username ?? ''}` : 'direct'
}
/** 可以跟随出口 IP 的字段：启动时查询后写入配置，配置里不保存这些字段的值。 */
export const fingerprintRegionFieldSchema = z.enum(['timezone', 'languages', 'geolocation'])
export type FingerprintRegionField = z.infer<typeof fingerprintRegionFieldSchema>
export const fingerprintRegionFields = fingerprintRegionFieldSchema.options

export function matchFingerprintRegion(
  config: FingerprintConfig,
  fields: readonly FingerprintRegionField[],
  exit: FingerprintProxyExit
): FingerprintConfig {
  const locale = {
    ...config.locale,
    ...(fields.includes('languages') && { languages: exit.languages }),
    ...(fields.includes('timezone') && { timezone: exit.timezone }),
  }
  const permission = config.geolocation?.permission
  return {
    ...config,
    ...(Object.keys(locale).length > 0 && { locale }),
    ...(fields.includes('geolocation') && {
      geolocation: {
        mode: 'fixed',
        latitude: exit.latitude,
        longitude: exit.longitude,
        accuracy: 1000,
        ...(permission && { permission }),
      },
    }),
    // 掩码的公网地址就是出口：轮换代理后也不会和出口对不上。
    ...(config.webrtc?.mode === 'masked' && { webrtc: { ...config.webrtc, public_ip: exit.ip } }),
  }
}

/**
 * 菜单栏、Dock 和任务栏占用的高度，取自实测模板。Mac、Windows 没有这些区域的屏幕本身就是检测信号。
 * Linux 取 Ubuntu 的 GNOME（Wayland，26.04 起只有 Wayland）：Chrome 走原生 Wayland，可用区域就是整屏。
 */
const screenInsets: Record<FingerprintPlatform, { top: number; bottom: number }> = {
  macos: { top: 30, bottom: 61 },
  windows: { top: 0, bottom: 48 },
  linux: { top: 0, bottom: 0 },
}
export function fingerprintScreenArea(platform: FingerprintPlatform, width: number, height: number) {
  const { top, bottom } = screenInsets[platform]
  return { avail_left: 0, avail_top: top, avail_width: width, avail_height: height - top - bottom }
}

/**
 * 模板写的是真机的值：内核不接受超过这台电脑的 CPU 和内存，也不认识自己能力清单里没有的字段
 * （较旧的构建没有平台认证器和两项噪声）。
 */
function fitKernel(config: FingerprintConfig, kernel: FingerprintKernelLimits): FingerprintConfig {
  const { hardware, webgl_image: image, ...rest } = config
  const fitted: FingerprintConfig = { ...rest }
  if (hardware) {
    const { hardware_concurrency: processors, device_memory_gib: memory, platform_authenticator, ...others } = hardware
    fitted.hardware = {
      ...others,
      ...(processors && { hardware_concurrency: Math.min(processors, kernel.maxHardwareConcurrency) }),
      ...(memory && kernel.deviceMemoryGib.length > 0 && {
        device_memory_gib: kernel.deviceMemoryGib.includes(memory)
          ? memory
          : (Math.max(...kernel.deviceMemoryGib) as typeof memory),
      }),
      ...(platform_authenticator !== undefined && kernel.platformAuthenticator && { platform_authenticator }),
    }
  }
  if (image) {
    const { compute, integer, ...mode } = image
    fitted.webgl_image = {
      ...mode,
      ...(compute && kernel.webglCompute && { compute }),
      ...(integer && kernel.webglInteger && { integer }),
    }
  }
  return fitted
}
type FingerprintKernelLimits = Pick<
  FingerprintKernel,
  'deviceMemoryGib' | 'maxHardwareConcurrency' | 'webglCompute' | 'webglInteger' | 'platformAuthenticator'
>

/** 把模板写进一个环境的配置；`pick` 决定模板里随机字段的取值。 */
export function applyFingerprintTemplate(
  template: FingerprintTemplate,
  identity: Pick<
    FingerprintConfig,
    'seed' | 'proxy' | 'locale' | 'geolocation' | 'webrtc' | 'privacy' | 'local_network' | 'content_blocking' | 'developer_tools' | 'tls'
  >,
  pick: (values: readonly number[], key: string) => number,
  kernel: FingerprintKernelLimits
): FingerprintConfig {
  const device = structuredClone(template.device) as Record<string, Record<string, unknown>>
  for (const [dotted, values] of Object.entries(template.variants)) {
    const keys = dotted.split('.')
    const last = keys.pop()!
    keys.reduce((node, key) => node[key] as Record<string, unknown>, device as Record<string, unknown>)[last] =
      pick(values, dotted)
  }
  return fitKernel({ ...device, os: template.platform, ...identity } as FingerprintConfig, kernel)
}

/** WebGL 1、2 用同一块 GPU、同一组标签；目录没有 WebGPU 架构时保持原生。 */
export function fingerprintGpuGraphics(gpu: FingerprintGpu): NonNullable<FingerprintConfig['graphics']> {
  const identity = { mode: 'alias' as const, vendor_label: gpu.webgl.vendor, renderer_label: gpu.webgl.renderer }
  return {
    mode: 'profile',
    surfaces: {
      webgl1: { identity },
      webgl2: { identity },
      ...(gpu.webgpu && {
        webgpu: {
          identity: {
            mode: 'alias' as const,
            vendor_label: gpu.webgpu.vendor,
            renderer_label: gpu.webgpu.vendor,
            architecture_label: gpu.webgpu.architecture,
          },
        },
      }),
    },
  }
}

/** UA-CH 的平台名（`Sec-CH-UA-Platform`），也是自定义身份里 `hints.platform` 的写法。iPhone 的 Safari 不发 UA-CH。 */
export const fingerprintOsHints: Record<Exclude<FingerprintOs, 'ios'>, string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
  android: 'Android',
}
/** 真实 Chrome 在各桌面系统上的 UA 系统段、`navigator.platform` 和 UA-CH 的架构。 */
export const fingerprintDesktopIdentities: Record<
  FingerprintDesktopOs,
  { system: string; navigatorPlatform: string; architecture: 'arm' | 'x86' }
> = {
  macos: { system: 'Macintosh; Intel Mac OS X 10_15_7', navigatorPlatform: 'MacIntel', architecture: 'arm' },
  windows: { system: 'Windows NT 10.0; Win64; x64', navigatorPlatform: 'Win32', architecture: 'x86' },
  linux: { system: 'X11; Linux x86_64', navigatorPlatform: 'Linux x86_64', architecture: 'x86' },
}
/**
 * 页面读到的 User-Agent。真实 Chrome 已经精简 UA：版本写成 `<大版本>.0.0.0`，macOS 固定写 10_15_7，
 * Windows 固定写 NT 10.0；系统版本和完整版本只出现在 UA-CH 里。
 */
export function fingerprintUserAgentString(os: FingerprintDesktopOs, version: string) {
  const major = version.split('.')[0]
  return `Mozilla/5.0 (${fingerprintDesktopIdentities[os].system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
}
/**
 * 在别的系统的内核上声称这个桌面系统：原生写法的身份换成完整的自定义身份（内核不从 UA 推断 hints，要写全），
 * 同名字段只写在 hints 里，否则内核拒绝。Linux 的 Chrome 报空的系统版本，别的内核省略会报本机的，所以写空字符串
 * （0.30.0 起的内核接受，见 `fingerprintKernelLinux`）。`engine` 是内核的 Chromium 版本，没写浏览器版本时用它。
 */
export function fingerprintCrossIdentity(
  userAgent: FingerprintConfig['user_agent'],
  os: FingerprintDesktopOs,
  engine: string
): NonNullable<FingerprintConfig['user_agent']> {
  const { platform_version, architecture, bitness, wow64, custom: _custom, ...rest } = userAgent ?? {}
  const identity = fingerprintDesktopIdentities[os]
  return {
    ...rest,
    brand: 'Google Chrome',
    custom: {
      string: fingerprintUserAgentString(os, rest.version ?? engine),
      navigator_platform: identity.navigatorPlatform,
      hints: {
        platform: fingerprintOsHints[os],
        ...((platform_version || os === 'linux') && { platform_version: os === 'linux' ? '' : platform_version }),
        architecture: architecture ?? identity.architecture,
        bitness: bitness ?? '64',
        wow64: wow64 ?? false,
        mobile: false,
        model: '',
      },
    },
  }
}
/** iPhone 上 Safari 的 `navigator.platform`。 */
export const fingerprintIosNavigatorPlatform = 'iPhone'
/** 内核能不能声称 iPhone：不发 UA-CH，并且能隐藏 Safari 没有的全部接口。 */
export const fingerprintKernelIos = (kernel: Pick<FingerprintKernel, 'engine' | 'clientHintsNone' | 'hideApis'>) =>
  kernel.engine !== 'gecko' && Boolean(kernel.clientHintsNone) && fingerprintHideApis.every((name) => kernel.hideApis?.includes(name))
/**
 * 内核能不能声称 Linux。真实的 Linux Chrome 报空的系统版本（`Sec-CH-UA-Platform-Version: ""`），
 * Mac、Windows 的内核没写的 hint 保持构建的值，所以要在自定义身份里写空值；0.30.0 之前只有 Linux 构建接受空值。
 */
export const fingerprintKernelLinux = (kernel: Pick<FingerprintKernel, 'platform' | 'customEmptyPlatformVersion'>) =>
  kernel.platform === 'linux' || Boolean(kernel.customEmptyPlatformVersion)
/**
 * 配置声称的系统：保存的配置都写着 `os`。没有的只有对话默认指纹的种子，它在这台电脑上按内核所在的系统展开。
 */
export const fingerprintClaimedOs = (config: { os?: FingerprintOs | undefined }, build: FingerprintPlatform): FingerprintOs =>
  config.os ?? build
/** 这个系统的真机会报的缩放比：Mac 只有 1 和 2，Windows、Linux 不低于 1（内核 strict 的规则）。 */
export const fingerprintScaleFactors = (values: readonly number[], os: FingerprintOs) =>
  values.filter((value) => (os === 'macos' ? value === 1 || value === 2 : value >= 1))
/** 这个系统的真机会报的内存：Apple 芯片的 Mac 至少 8 GB（内核 strict 的规则）。 */
export const fingerprintMemoryOptions = (values: readonly number[], os: FingerprintOs) =>
  values.filter((value) => os !== 'macos' || value >= 8)

type SurfaceIdentity = { mode?: string; vendor_label?: string; renderer_label?: string; architecture_label?: string }
const identityOf = (surface: unknown): SurfaceIdentity | undefined =>
  surface && typeof surface === 'object' ? (surface as { identity?: SurfaceIdentity }).identity : undefined
/** 配置里的 WebGL 身份对应目录里的哪块 GPU；没有用别名或不在目录里时为 undefined。 */
export function fingerprintConfigGpu(
  config: Pick<FingerprintConfig, 'graphics'>,
  gpus: readonly FingerprintGpu[]
): FingerprintGpu | undefined {
  const identity = identityOf(config.graphics?.surfaces?.webgl2)
  return identity?.mode === 'alias'
    ? gpus.find((gpu) => gpu.webgl.renderer === identity.renderer_label && gpu.webgl.vendor === identity.vendor_label)
    : undefined
}

/** 系统和样本引用留在管理端，启动时按内核映射跨系统身份。 */
export type FingerprintKernelConfig = Omit<FingerprintConfig, 'os' | 'gpu_selection'>
type Surface = { extensions?: z.infer<typeof extensions>; features?: z.infer<typeof features> }
function withDenied(surface: Surface, key: 'extensions' | 'features', names: readonly string[]): Surface {
  if (!names.length || identityOf(surface)?.mode !== 'alias') return surface
  const rules = surface[key]
  const require = rules?.require?.filter((name) => !names.includes(name.toLowerCase()))
  return {
    ...surface,
    [key]: {
      ...(require?.length && { require }),
      deny: [...new Set([...(rules?.deny ?? []), ...names])],
    },
  }
}
/**
 * Gecko 没有 surfaces identity 别名，deny 直接按 API 版本写进 surfaces（只减不增）：
 * 保留已有 deny 并去重，从 require 里剔掉被隐藏的扩展（大小写不敏感）。
 * surface 不存在时仅创建带 deny 的 extensions 对象；`inherit`/`native` 字符串形态会被显式对象替代，
 * 这正是 deny 要生效的含义。
 */
function geckoWithDenied(surface: unknown, names: readonly string[]): Surface {
  const base: Surface = surface && typeof surface === 'object' ? surface : {}
  const denied = new Set(names.map((name) => name.toLowerCase()))
  const require = base.extensions?.require?.filter((name) => !denied.has(name.toLowerCase()))
  return {
    ...base,
    extensions: {
      ...(require?.length && { require }),
      deny: [...new Set([...(base.extensions?.deny ?? []), ...names])],
    },
  }
}
/**
 * 声称别的系统时交给内核的配置。strict 按内核所在系统的格式查 GPU 标签、缩放比和内存，Windows 的显卡、
 * 125% 缩放在 Mac 的内核上都会被拒绝，所以写 `coherence: off`；`off` 一并关掉的检查由
 * `fingerprintClaimProblem` 按声称的系统补上。GPU 是别的系统的型号时，再隐藏这台电脑的后端多出来、
 * 那个系统的真机没有的 WebGL 扩展和 WebGPU 特性（内核只能隐藏原生能力，加不出那边多的）。
 * 这些都不写进保存的配置：同一份配置在对应系统的内核上照常按 strict 运行。
 */
export function fingerprintKernelConfig(
  config: FingerprintConfig,
  catalog: Pick<FingerprintCatalog, 'kernel' | 'gpus' | 'crossPlatform'>
): FingerprintKernelConfig {
  const build = catalog.kernel.platform
  const { os: _os, gpu_selection: _selection, ...native } = config
  const os = fingerprintClaimedOs(config, build)
  if (os === build) return native
  if (catalog.kernel.engine === 'gecko') {
    if (!firefoxDesktopTargets(catalog.kernel) || !fingerprintIsDesktopOs(os))
      throw new Error('Firefox 只支持内核所在系统的桌面配置')
    const major = catalog.kernel.firefoxVersion.split('.')[0]
    const identity = {
      windows: ['Windows NT 10.0; Win64; x64', 'Win32', 'Windows NT 10.0; Win64; x64', 'Windows'],
      linux: ['X11; Linux x86_64', 'Linux x86_64', 'Linux x86_64', 'X11'],
      macos: ['Macintosh; Intel Mac OS X 10.15', 'MacIntel', 'Intel Mac OS X 10.15', 'Macintosh'],
    } as const
    const [system, platform, oscpu, app] = identity[os]
    const claimed: FingerprintKernelConfig = { ...native, user_agent: { custom: {
      string: `Mozilla/5.0 (${system}; rv:${major}.0) Gecko/20100101 Firefox/${major}.0`,
      navigator_platform: platform, app_version: `5.0 (${app})`, oscpu,
      ...native.user_agent?.custom,
    } } }
    // 声称别的系统的 GPU 时，按目录规则隐藏宿主后端多出来、声称系统真机没有的扩展（只减不增）。
    // 无规则（样本尚未采集，如 Windows/Linux 的 Firefox 样本）时原样透传，不猜测。
    const selection = config.gpu_selection
    const rule = selection && selection.platform !== build
      ? catalog.crossPlatform.find((item) => item.build === build && item.gpu === selection.platform)
      : undefined
    if (!rule || (!rule.webgl1Extensions?.length && !rule.webgl2Extensions?.length)) return claimed
    const surfaces = native.graphics?.surfaces ?? {}
    return {
      ...claimed,
      graphics: {
        ...native.graphics,
        surfaces: {
          ...surfaces,
          ...(rule.webgl1Extensions?.length && { webgl1: geckoWithDenied(surfaces.webgl1, rule.webgl1Extensions) }),
          ...(rule.webgl2Extensions?.length && { webgl2: geckoWithDenied(surfaces.webgl2, rule.webgl2Extensions) }),
        },
      },
    }
  }
  const claimed: FingerprintKernelConfig = fingerprintIsDesktopOs(os)
    ? { ...native, user_agent: fingerprintCrossIdentity(native.user_agent, os, catalog.kernel.chromiumVersion) }
    : native
  const gpu = fingerprintConfigGpu(config, catalog.gpus)
  const rule =
    gpu && gpu.platform !== build
      ? catalog.crossPlatform.find((item) => item.build === build && item.gpu === gpu.platform)
      : undefined
  const surfaces = config.graphics?.surfaces
  if (!rule || !surfaces) return { ...claimed, coherence: 'off' }
  const { webgl1, webgl2, webgpu } = surfaces
  return {
    ...claimed,
    coherence: 'off',
    graphics: {
      ...config.graphics!,
      surfaces: {
        ...surfaces,
        ...(typeof webgl1 === 'object' && { webgl1: withDenied(webgl1, 'extensions', rule.webglExtensions) }),
        ...(typeof webgl2 === 'object' && { webgl2: withDenied(webgl2, 'extensions', rule.webglExtensions) }),
        ...(typeof webgpu === 'object' && { webgpu: withDenied(webgpu, 'features', rule.webgpuFeatures) }),
      },
    },
  }
}
/** 有窗口时 Chrome 的标签栏和工具栏的高度：手机画面画在内容区左上角，按 1:1，窗口刚好放下整块屏幕。 */
const browserFrameHeight = 88
/**
 * 声称别的系统时 engine 加的启动参数，不写进配置。
 * - 关掉这台电脑的 Chrome 默认有、声称的系统的 Chrome 默认没有的网页接口（`platformFeatures`），页面能查到的接口集
 *   就和那个系统一样；那个系统多出来的接口加不出来。iPhone 按 Android 的接口集关，Safari 另外没有的由 `hide_apis` 隐藏。
 * - 手机按手机屏幕的大小开窗口（参考 AdsPower 手机环境的固定分辨率窗口）。窗口可以随意拖动，页面读不到它；
 *   屏幕放不下时 Chrome 自己收进屏幕，下面的部分看不到（内核还不会按窗口缩放）。
 */
export function fingerprintClaimSwitches(
  config: FingerprintConfig,
  catalog: Pick<FingerprintCatalog, 'kernel' | 'platformFeatures'>
): string[] {
  const build = catalog.kernel.platform
  const os = fingerprintClaimedOs(config, build)
  if (catalog.kernel.engine === 'gecko' || os === build) return []
  const target = os === 'ios' ? 'android' : os
  const extra = Object.entries(catalog.platformFeatures ?? {})
    .filter(([, present]) => present[build] && !present[target])
    .map(([name]) => name)
    .sort()
  const { display } = config
  return [
    ...(extra.length ? [`--disable-blink-features=${extra.join(',')}`] : []),
    ...(config.form_factor === 'mobile' && display?.width && display.height
      ? [`--window-size=${display.width},${display.height + browserFrameHeight}`]
      : []),
  ]
}
/**
 * 跨系统时补充目标系统的约束。本机 Windows 配置也可能从别的电脑迁入，提前定位超出本机能力的字段。
 * GPU 和声称的系统对不上不算错误，由编辑器提示。返回第一条问题。
 */
export function fingerprintClaimProblem(
  config: FingerprintConfig,
  catalog: Pick<FingerprintCatalog, 'kernel' | 'gpus' | 'templates'>
): { path: string; message: string } | undefined {
  const { kernel, gpus, templates } = catalog
  const os = fingerprintClaimedOs(config, kernel.platform)
  const selected = config.gpu_selection
  const version = kernel.engine === 'gecko' ? kernel.firefoxVersion : kernel.chromiumVersion
  if (selected && (selected.platform !== os || selected.engine !== (kernel.engine === 'gecko' ? 'gecko' : 'chromium') ||
    (selected.version && selected.version.split('.')[0] !== version.split('.')[0])))
    return { path: 'gpu_selection', message: '请重新选择与当前系统和内核版本匹配的显卡' }
  if (os === kernel.platform)
    return os === 'windows' && kernel.engine !== 'gecko' ? deviceLimitsProblem(config, kernel, os) : undefined
  if (kernel.engine === 'gecko') {
    if (!firefoxDesktopTargets(kernel) || !fingerprintIsDesktopOs(os))
      return { path: 'os', message: '此 Firefox 内核不支持选择该系统' }
    if ((config.hardware?.hardware_concurrency ?? 0) > kernel.maxHardwareConcurrency)
      return { path: 'hardware.hardware_concurrency', message: 'CPU 核数不能超过这台电脑' }
    return undefined
  }
  // 模板已生成的跨系统身份包含 hints，只有同机显式身份不能再换算。
  if (fingerprintIsDesktopOs(os) && config.user_agent?.custom && !config.user_agent.custom.hints)
    return { path: 'user_agent.custom', message: '桌面自定义身份只支持在同一系统上启动' }
  if (os === 'linux' && !fingerprintKernelLinux(kernel))
    return { path: 'os', message: '此内核不支持声称 Linux，否则会暴露本机的系统版本' }
  const surfaces = config.graphics?.surfaces
  const [first, second] = [surfaces?.webgl1, surfaces?.webgl2].map(identityOf)
  const aliased = [first, second].filter((identity) => identity?.mode === 'alias')
  if (
    aliased.length === 1 ||
    (aliased.length === 2 &&
      (first!.vendor_label !== second!.vendor_label || first!.renderer_label !== second!.renderer_label))
  )
    return { path: 'graphics', message: 'WebGL 1 和 WebGL 2 要用同一块 GPU 的标签' }
  // 手机的显卡跟着机型（模板）走，不在 GPU 目录里。
  const phoneGpu = () =>
    fingerprintDevicePool(templates, os).some((template) => {
      const identity = identityOf(template.device.graphics?.surfaces?.webgl2)
      return identity?.vendor_label === first!.vendor_label && identity?.renderer_label === first!.renderer_label
    })
  if (first?.mode === 'alias' && !fingerprintConfigGpu(config, gpus) && !phoneGpu())
    return { path: 'graphics', message: '声称别的系统时，GPU 只能从目录里选' }
  const webgpu = identityOf(surfaces?.webgpu)
  if (
    webgpu?.mode === 'alias' &&
    !gpus.some(
      (gpu) => gpu.webgpu?.vendor === webgpu.vendor_label && gpu.webgpu?.architecture === webgpu.architecture_label
    )
  )
    return { path: 'graphics.surfaces.webgpu', message: '声称别的系统时，WebGPU 只能跟随目录里的 GPU' }
  return deviceLimitsProblem(config, kernel, os)
}

function deviceLimitsProblem(config: FingerprintConfig, kernel: FingerprintKernel, os: FingerprintOs) {
  const scale = config.display?.device_scale_factor
  if (scale !== undefined && !(os === kernel.platform && config.form_factor === 'mobile') && !fingerprintScaleFactors([scale], os).length)
    return {
      path: 'display.device_scale_factor',
      message: os === 'macos' ? 'Mac 的缩放比只有 100% 和 200%' : '缩放比不能低于 100%',
    }
  const cores = config.hardware?.hardware_concurrency
  if (cores !== undefined && cores > kernel.maxHardwareConcurrency)
    return { path: 'hardware.hardware_concurrency', message: 'CPU 核数不能超过这台电脑' }
  const memory = config.hardware?.device_memory_gib
  if (memory !== undefined && !kernel.deviceMemoryGib.includes(memory))
    return { path: 'hardware.device_memory_gib', message: '内存不能超过这台电脑能声明的大小' }
  if (memory !== undefined && !fingerprintMemoryOptions([memory], os).length)
    return { path: 'hardware.device_memory_gib', message: 'Mac 的内存至少 8 GB' }
  return undefined
}
