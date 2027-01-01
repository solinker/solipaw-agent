import type { PluginEntry } from '@solipaw/api/desktop'
import { useLocale } from '@/i18n/locale-provider'

const english: Record<string, string> = {
  '文件工具': 'File Tools',
  '在本机预览并导入 Excel、CSV 和 JSON 表格。': 'Preview and import Excel, CSV and JSON tables on this device.',
  '仅处理你选择的文件。导入不会发送给模型，分析时需另行选择表格。': 'Only files you choose are read. Importing sends nothing to the model. Select a table separately for analysis.',
  '读取所选文件': 'Read selected files',
  '读取所选文件的内容，临时保留已导入的表格。': 'Read the files you choose and keep imported tables temporarily.',
  '数据工具': 'Data Tools',
  '在本机筛选、排序、汇总和关联本轮授权的表格，准备 Excel 导出。': 'Filter, sort, summarize and join authorized tables locally, then prepare Excel exports.',
  '仅处理本轮选定的数据。列名、数量和部分分组统计会发给当前模型。明细留在本机，导出文件需手动保存。': 'Only selected tables are available this turn. Column names, counts and some grouped statistics go to the current model. Detail rows stay local. Save exports manually.',
  '读取表格信息': 'Read table information',
  '向当前模型提供表格数量、行列数和列名。': 'Share table counts, row and column counts, and column names with the current model.',
  '分析表格': 'Analyze tables',
  '在本机筛选、排序和关联，每次汇总向模型提供统计值和最多 10 个分组名称。': 'Filter, sort and join locally. Share statistics and up to 10 group names per aggregation with the model.',
  '准备导出': 'Prepare exports',
  '生成可预览的导出结果，保存文件时由你确认。': 'Prepare a preview. You choose when to save the file.',
  'Pi 浏览器助手': 'Pi browser assistant',
  '在选定的浏览器标签页中读取网页、打开链接、操作元素，支持暂停和人工接管。': 'Read a selected browser tab, open links, and interact with the page. Pause at any time to take over.',
  '本机插件目录': 'Local plugin catalog',
  '搜索插件名称、功能或作者': 'Search by plugin name, capability, or author',
  '仅看已启用': 'Enabled only',
  '已启用': 'Enabled',
  '已停用': 'Disabled',
  '停用': 'Disable',
  '启用': 'Enable',
  '管理权限': 'Permissions',
  '官方': 'Official',
  '助手可按需使用已启用的工具。插件设置和权限按工作空间保存在本机。': 'The assistant can use enabled tools as needed. Settings and permissions are stored locally per workspace.',
  '没有匹配的插件': 'No matching plugins',
  '清除筛选': 'Clear filters',
  '插件变更会停止正在使用插件的任务。': 'Changing plugins stops tasks that are currently using them.',
  '取消': 'Cancel',
  '保存权限': 'Save permissions',
  '操作失败，请刷新后重试。': 'Could not save changes. Refresh and try again.',
  '读取网页': 'Read pages',
  '读取页面快照或等待文字出现。快照可能含有敏感信息。': 'Read page snapshots or wait for text. Snapshots can include sensitive content.',
  '打开网页': 'Navigate',
  '在选定的标签页中打开 HTTP 或 HTTPS 地址。': 'Open HTTP or HTTPS addresses in the selected tab.',
  '操作页面': 'Interact',
  '点击、悬停、填写、选择和滚动。': 'Click, hover, fill forms, select options, and scroll.',
  '必选': 'Required',
  '本机识别图片文字': 'Recognize image text locally',
  '仅在对话中逐次确认。使用随包中英文语言包在本机识别选定图片或画布，模型只收到识别文字和置信度。识别会占用本机内存，结果可能有误。': 'Approve each request in chat. Bundled English and Chinese OCR runs locally on an image or canvas. Only text and confidence go to the model. OCR uses memory and can make mistakes.',
  '发送局部截图': 'Share image crop',
  '仅在对话中逐次确认。将选定图片或画布的可见区域发送给支持视觉的模型，可能包含隐私信息并产生模型费用。': 'Approve each request in chat. The selected visible image or canvas goes to the vision model. It may contain private data and incur model charges.',
  '普通对话首次打开网页可直接执行。读取页面、后续导航和操作需确认。获准读取的内容会发送给当前模型或已连接的外部 Agent。': 'The first navigation in a normal chat can run directly. Page reads, subsequent navigation and interactions require approval. Approved snapshots go to the current model or connected external agent.',
  '插件配置无效，未授予权限。': 'Invalid plugin settings. No permissions granted.',
  '插件列表已更新，请重新确认。': 'The catalog changed. Review the latest settings and try again.',
  '工作空间已切换，请重新打开插件中心。': 'Your workspace changed. Reopen the plugin catalog.',
}

export function usePluginText() {
  const { locale, t } = useLocale()
  return (source: string) => locale === 'en-US' ? english[source] ?? t(source) : source
}

export function labels(entry: PluginEntry, t: ReturnType<typeof usePluginText>) {
  const { manifest } = entry
  return {
    name: t(manifest.name),
    description: t(manifest.description),
    source: t('官方'),
  }
}
