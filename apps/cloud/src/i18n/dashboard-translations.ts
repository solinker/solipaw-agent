import type { Locale } from './locale'

export const dashboardTranslations: Record<string, string> = {
  '下载桌面版': 'Download desktop app',
  '用户控制台': 'Dashboard',
  '进入控制台': 'Go to dashboard',
  '账号与安全': 'Account and security',
  '显示名称': 'Display name',
  '退出登录': 'Sign out',
  '退出登录失败，请重试。': 'Could not sign out. Try again.',
  '保存': 'Save',
  '已保存': 'Saved',
  '保存失败，请重试。': 'Could not save your changes. Try again.',
  '正在保存…': 'Saving…',
  '操作失败，请重试。': 'Something went wrong. Try again.',
  '设置登录密码': 'Set a password',
  '修改密码': 'Change password',
  '修改后需要使用新密码重新登录。': 'Sign in again with your new password after saving.',
  '当前密码': 'Current password',
  '新密码': 'New password',
  '确认新密码': 'Confirm new password',
  '更新密码': 'Update password',
  '正在修改…': 'Updating…',
  '取消': 'Cancel',
  '浏览器并发授权': 'Browser license',
  '授权状态': 'License status',
  '正常': 'Active',
  '已停用': 'Disabled',
  '每台设备并发上限': 'Concurrent browsers per device',
  '占用名额的设备': 'Devices using slots',
  '运行中的浏览器': 'Browsers running',
  '每台设备单独计算并发。运行数量为所有设备的合计，同一浏览器中的多个标签页共用一个名额。':
    'The limit applies to each device separately. The total counts browsers on all devices. Tabs in one browser share a slot.',
  '已登记的设备': 'Registered devices',
  '最近在线': 'Last seen',
  '尚未登记设备。在桌面客户端登录后，你的设备会显示在这里。':
    'No registered devices yet. Sign in to the desktop app to see your devices here.',
}

export const dashboardText = (locale: Locale) => (text: string) =>
  locale === 'en-US' ? dashboardTranslations[text] ?? text : text
