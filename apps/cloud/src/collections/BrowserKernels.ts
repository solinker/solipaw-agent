import type { CollectionConfig } from 'payload'
import { browserKernelIdentitySchema } from '@solipaw/contracts'
import { platformAdmin } from '../access/identity'

export const BrowserKernels: CollectionConfig = {
  slug: 'browser-kernels',
  labels: { singular: '浏览器内核', plural: '浏览器内核' },
  admin: {
    group: '内置浏览器',
    useAsTitle: 'milestone',
    defaultColumns: ['engine', 'milestone', 'version', 'macArm64', 'macX64', 'winX64', 'linuxX64', 'enabled'],
    description:
      '先发布安装包，再勾选对应系统并启用。Firefox 供用户手动选择，自动化任务使用 Chromium。',
  },
  access: { create: platformAdmin, read: platformAdmin, update: platformAdmin, delete: platformAdmin },
  fields: [
    {
      name: 'engine',
      label: '内核类型',
      type: 'select',
      required: true,
      defaultValue: 'chromium',
      options: [{ label: 'Chromium', value: 'chromium' }, { label: 'Firefox（Gecko）', value: 'gecko' }],
    },
    {
      name: 'milestone',
      label: '大版本',
      type: 'text',
      required: true,
      unique: true,
      admin: { description: '例如 m159 或 f162。' },
    },
    {
      name: 'version',
      label: '详细版本',
      type: 'text',
      required: true,
      admin: { description: '与安装包一致，例如 159.0.8154.59 或 162.0.1。' },
      validate: (value: string | null | undefined, { siblingData }: { siblingData: Record<string, unknown> }) =>
        browserKernelIdentitySchema.safeParse({ ...siblingData, version: value }).success ||
        '内核类型、大版本和详细版本不一致',
    },
    {
      type: 'row',
      fields: [
        { name: 'macArm64', label: 'macOS（Apple 芯片）', type: 'checkbox', required: true, defaultValue: false },
        { name: 'macX64', label: 'macOS（Intel）', type: 'checkbox', required: true, defaultValue: false },
        { name: 'winX64', label: 'Windows x64', type: 'checkbox', required: true, defaultValue: false },
        { name: 'linuxX64', label: 'Linux x64', type: 'checkbox', required: true, defaultValue: false },
      ],
    },
    { name: 'enabled', label: '启用', type: 'checkbox', required: true, defaultValue: false },
  ],
}
