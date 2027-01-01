import { agentTranslations } from '@/agents/translations'
import { chatTranslations } from '@/chat/translations'
import { authTranslations } from './auth-translations'
import { settingsTranslations } from './settings-translations'
import { browserSettingsTranslations } from './browser-settings-translations'
import { workbenchTranslations } from './workbench-translations'
import { browserTranslations } from './browser-translations'
import { errorTranslations } from './error-translations'
import { uiTranslations } from './ui-translations'
import { desktopTranslations } from './desktop-translations'
import { proxyPoolTranslations } from './proxy-pool-translations'
import { storageTranslations } from './storage-translations'

/** Registered app dictionary; later sections override earlier ones. */
export const englishTranslations: Record<string, string> = {
  ...authTranslations,
  ...browserSettingsTranslations,
  ...settingsTranslations,
  ...workbenchTranslations,
  ...chatTranslations,
  ...agentTranslations,
  ...browserTranslations,
  ...errorTranslations,
  ...uiTranslations,
  ...desktopTranslations,
  ...proxyPoolTranslations,
  ...storageTranslations,
  '添加时间': 'Added',
  '尚未添加扩展': 'No extensions added yet',
  '已在本机保存 {count} 个扩展': 'Saved {count} extension(s) locally',
  '保存 {name} 失败': 'Could not save {name}',
  '所选名称和标签仅保存在本机。': 'Selected names and tags are stored on this device only.',
  '移除初始 Cookie 不会清空浏览器。': 'Removing initial cookies leaves browser data intact.',
  '可以离线创建配置。下载官方内核需要登录。': 'You can create profiles offline. Sign in to download an official browser engine.',
  '云端工作空间暂不可用': 'Cloud workspace is unavailable right now.',
  '当前使用离线模板，配置可保存在本机。启动前需要安装并校验内核。': 'Using an offline template. You can save this profile locally. Install and validate the browser engine before starting it.',
  '{version} 内核尚未下载': '{version} has not been downloaded.',
  '请登录后下载内核，或选择已安装的本机内核': 'Sign in to download a browser engine or select one installed on this computer.',
}
