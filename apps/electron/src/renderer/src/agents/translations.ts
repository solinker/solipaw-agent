export const agentTranslations: Record<string, string> = {
  'Agent 插件': 'Agent plugins',
  '内置插件': 'Built-in plugins',
  '连接外部 Agent': 'Connect an agent',
  '工作流': 'Workflows',
  '保存为工作流': 'Save as workflow',
  '只读核对中断任务': 'Check interrupted task · read only',
  '只读检查当前页面，判断上次任务的完成情况。不要重复操作。上次指令为「{task}」。':
    'Read the current page and check progress on the interrupted task. Do not repeat any actions. The request was “{task}”.',
  '悬停元素': 'Hover over',
  '等待文字出现': 'Wait for text',
  '只读任务需要一个已打开的网页，请先在浏览器中打开目标页面。': 'Open the target page before starting a read-only task.',
  '本轮允许读取当前页': 'Allow reads on this page for this turn',
  '本轮已允许读取当前页面，跳转或接管后失效。': 'Page reads are allowed for this turn until navigation or manual takeover.',
  '只能在原配置中核对中断的浏览器任务。': 'Select the original profile to check the interrupted task.',
  '本机临时连接': 'Temporary local connection',
  '仅允许外部工具操作一个标签页。每次读取和操作都要在此批准。页面内容可能发给外部模型，请检查其数据政策。':
    'An external tool can use one tab. Approve each read and action here. Page content may reach an external model. Check its data policy before pairing.',
  '请先在 Agent 插件中启用浏览器插件并授予读取权限。': 'Enable the browser plugin with read access in Agent plugins.',
  '先创建一个 m159 浏览器配置': 'Create an m159 browser profile first',
  '启动连接': 'Start connection',
  '断开连接': 'Disconnect',
  '连接已断开。': 'Disconnected.',
  '临时授权已到期。': 'The temporary grant expired.',
  '已配对的本机进程': 'The paired local process',
  '已有外部连接，请先断开。': 'Disconnect the existing agent first.',
  '无法启动本机连接。': 'Could not start a local connection.',
  '外部请求已取消，连接已断开。': 'Disconnected after the external request was cancelled.',
  '外部请求超时，连接已断开。': 'Disconnected after the external request timed out.',
  '授权有效至 {time}': 'Access until {time}',
  '复制临时授权串': 'Copy session token',
  '复制失败，请检查剪贴板权限。': 'Could not copy. Check clipboard permissions.',
  '授权串仅交给可信的本机进程。请勿写入对话、日志或共享配置。': 'Share the token only with a trusted local process. Keep it out of chats, logs and shared settings.',
  '已就绪，等待外部工具请求。': 'Ready for an external tool request.',
  '接入方式': 'How to connect',
  '把临时授权串放入外部进程的 SOLIPAW_SESSION 环境变量，然后启动对应客户端。':
    'Set SOLIPAW_SESSION for the external process to the temporary token, then start the client.',
  '在本机配置 stdio 服务，使用 Node.js 24 和服务入口的绝对路径。':
    'Configure a local stdio server with Node.js 24 and the absolute path to the server entry point.',
  '安装对应扩展。Harness 中使用 /solipaw connect 配对，再用 /solipaw snapshot 请求快照。':
    'Install the extension. In Harness, pair with /solipaw connect and read the page with /solipaw snapshot.',
  '离开此页、切换工作空间或 15 分钟到期后自动断开。浏览器继续运行。':
    'Disconnects when you leave this page, switch workspace or reach 15 minutes. Your browser stays open.',
}
