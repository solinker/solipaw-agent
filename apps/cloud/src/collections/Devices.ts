import type { CollectionConfig } from 'payload'
import { deny, platformAdmin } from '../access/identity'

export const Devices: CollectionConfig = {
  slug: 'devices', labels: { singular: '设备', plural: '设备' },
  admin: { group: '浏览器', useAsTitle: 'name', defaultColumns: ['name', 'owner', 'platform', 'appVersion', 'lastSeenAt', 'rolloutGroup', 'updateError'] },
  access: { create: deny, read: platformAdmin, update: deny, delete: deny },
  indexes: [{ fields: ['owner', 'installationKey'], unique: true }],
  fields: [
    { name: 'id', type: 'text', required: true, admin: { readOnly: true } },
    { name: 'owner', label: '账号', type: 'relationship', relationTo: 'users', required: true, index: true, admin: { readOnly: true } },
    { name: 'installationKey', type: 'text', required: true, hidden: true, admin: { hidden: true } },
    { name: 'name', label: '名称', type: 'text', required: true, maxLength: 100 },
    { name: 'platform', label: '平台', type: 'select', required: true, options: ['darwin', 'win32', 'linux'] },
    { name: 'appVersion', label: '客户端版本', type: 'text', required: true, maxLength: 50 },
    { name: 'lastSeenAt', label: '最近在线', type: 'date', required: true, admin: { date: { pickerAppearance: 'dayAndTime' } } },
    // 灰度发布（globals/DesktopRollout）：登记时由更新 ID 算出分组 0–99，组号小于灰度比例的设备先拿到灰度版本。
    { name: 'updateId', label: '更新 ID', type: 'text', index: true, maxLength: 36 },
    { name: 'rolloutGroup', label: '灰度分组', type: 'number', min: 0, max: 99 },
    // 客户端上报的最近一次更新失败；客户端版本变化（装上了新版本）时清空。
    { name: 'updateError', label: '更新失败', type: 'text', maxLength: 500 },
    { name: 'updateErrorAt', label: '失败时间', type: 'date', admin: { date: { pickerAppearance: 'dayAndTime' } } },
  ],
}
