export const dataManifest = Object.freeze({
  format: 1, id: 'solipaw.data', author: 'SoliPaw', version: '0.1.0',
  name: '数据工具', description: '在本机筛选、排序、汇总和关联本轮授权的表格，准备 Excel 导出。',
  notice: '仅处理本轮选定的数据。列名、数量和部分分组统计会发给当前模型。明细留在本机，导出文件需手动保存。',
  capabilities: [
    { id: 'read', required: true, name: '读取表格信息', description: '向当前模型提供表格数量、行列数和列名。' },
    { id: 'analyze', required: false, name: '分析表格', description: '在本机筛选、排序和关联，每次汇总向模型提供统计值和最多 10 个分组名称。' },
    { id: 'export', required: false, name: '准备导出', description: '生成可预览的导出结果，保存文件时由你确认。' },
  ],
} as const)

export type DataPermission = typeof dataManifest.capabilities[number]['id']

const permissions = new Map<string, DataPermission>([
  ['data_list', 'read'], ['data_describe', 'read'], ['data_filter', 'analyze'],
  ['data_sort', 'analyze'], ['data_aggregate', 'analyze'], ['data_join', 'analyze'], ['data_export', 'export'],
])
export const dataToolPermission = (name: string) => permissions.get(name)
