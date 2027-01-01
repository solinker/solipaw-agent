import {
  BotIcon,
  GlobeIcon,
  HardDriveIcon,
  InfoIcon,
  PaletteIcon,
  Settings2Icon,
  ShieldUserIcon,
} from 'lucide-react'

/** 设置侧栏的分组，按这个顺序显示；某组没有可见的分区（网页端的本机组、搜索没有命中）时整组不显示。 */
export const settingsGroups = [
  { id: 'preferences', label: '偏好设置' },
  { id: 'account', label: '账号' },
  { id: 'device', label: '本机' },
] as const

/**
 * 设置的各分区：设置页侧栏、顶栏面包屑和工作台搜索共用，按侧栏顺序排列（同组相邻）。`desktopOnly` 只在桌面端显示。
 * 顺序：先是最常改的偏好，再是账号与本机设置，「关于」放在最后。
 */
export const settingsSections = [
  {
    href: '/settings',
    label: '常规',
    group: 'preferences',
    icon: Settings2Icon,
    keywords:
      '语言 language locale',
  },
  {
    href: '/settings/appearance',
    label: '外观',
    group: 'preferences',
    icon: PaletteIcon,
    keywords:
      '主题 模式 浅色 深色 强调色 字体 字号 圆角 动画 颜色 导入 导出 appearance theme mode light dark accent font size radius motion color import export',
  },
  {
    href: '/settings/models',
    label: '模型服务',
    group: 'preferences',
    icon: BotIcon,
    keywords: '模型 服务商 对话 接口 密钥 系统提示词 AI model provider chat OpenAI compatible API key base URL system prompt',
  },
  {
    href: '/settings/profile',
    label: '账号与安全',
    group: 'account',
    icon: ShieldUserIcon,
    keywords: '账号 账户 个人资料 名称 姓名 邮箱 密码 修改 重设 退出登录 account profile security name email password reset change sign out',
  },
  {
    href: '/settings/browsers',
    label: '浏览器',
    group: 'device',
    icon: GlobeIcon,
    keywords: '浏览器 内核 下载 更新 同步 browser kernel download update sync',
    desktopOnly: true,
  },
  {
    href: '/settings/storage',
    label: '存储空间',
    group: 'device',
    icon: HardDriveIcon,
    keywords: '存储 磁盘 清理 缓存 数据目录 同步 冲突 storage disk clean cache sync conflicts',
    desktopOnly: true,
  },
  {
    href: '/settings/local',
    label: '关于',
    group: 'device',
    icon: InfoIcon,
    keywords: '关于 本机 版本 更新 日志 数据 加密 about version update log device local data',
    desktopOnly: true,
  },
] satisfies {
  href: string
  label: string
  group: (typeof settingsGroups)[number]['id']
  icon: unknown
  keywords: string
  desktopOnly?: boolean
}[]

export function settingsSectionOf(pathname: string) {
  return settingsSections.find((item) =>
    pathname === item.href ||
    (item.href === '/settings' && pathname === '/settings/general'))
}
