import { isIPv4 } from 'node:net'
import { SessionError, approvalTimeout, takeSession, tools } from '../../packages/mcp-server/src/session.js'

export const name = 'solipaw-guide'
export const inject = ['commands', 'tools']

const usage = [
  'SoliPaw · 巧狸指纹浏览器',
  '/solipaw connect  为当前 DSH 对话启用桌面端浏览器工具，需预先设置 SOLIPAW_SESSION',
  '/solipaw snapshot  申请读取指定页面，结果会出现在 DSH 对话记录中',
  '/solipaw click e4  用最新快照中的元素编号申请一次点击',
  '/solipaw disconnect  停止此进程的所有 SoliPaw 调用',
  '/solipaw setup  创建独立浏览器配置',
  '/solipaw model  添加自己的模型服务',
  '/solipaw agent  在指定的浏览器标签页中使用 Pi 助手',
  '/solipaw check <Base URL>  离线检查公开的模型服务地址格式，请勿输入密钥',
  '/solipaw 409  排查浏览器并发名额',
  '/solipaw download  显示官网下载链接',
].join('\n')

const success = text => ({ kind: 'success', text })
const error = text => ({ kind: 'error', text })

// Match Electron's URL rules without importing the workbench or making a network request.
// Neither command output nor diagnostics should copy potentially sensitive input.
function checkAddress(raw) {
  if (raw.length > 2048 || !/^https?:\/\/[^/]/iu.test(raw) || /[\p{Cc}\s\\?#]/u.test(raw)) {
    return error('请填写单个 HTTPS 或本机 HTTP 根地址。不要包含密钥、查询参数或片段。')
  }
  const url = URL.parse(raw)
  if (!url || url.username || url.password || url.href.replace(/\/+$/, '').length > 2048) {
    return error('地址格式无效。请检查主机和端口，移除用户名、密码等凭据。')
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' ||
    (isIPv4(url.hostname) && url.hostname.startsWith('127.'))
  if (url.protocol === 'http:' && !loopback) return error('仅本机回环地址允许 HTTP。远程模型服务需要 HTTPS。')
  if (/\/(?:models|chat\/completions|responses)\/*$/i.test(url.pathname)) {
    return error('请去掉末尾的具体接口路径。例如 /v1/chat/completions 应只填到 /v1。')
  }
  return success('地址格式可用。未联网，也未验证密钥或模型。在 SoliPaw 中测试连接可能产生模型费用。')
}

function handle({ rawInput }) {
  const input = rawInput.trim()
  switch (input) {
    case '':
    case 'help':
      return success(usage)
    case 'setup':
      return success([
        '打开 SoliPaw，可以跳过登录。在「配置管理」中新建配置，选择内核并保存。',
        '本机记录可离线创建。请在「设置 → 浏览器」检查内核安装情况，下载官方内核需要登录。',
        '从配置列表启动浏览器。支持在线授权的内核仍需联网申请并发名额。',
        '本指令只提供指引，不会连接或操作你的浏览器。',
      ].join('\n'))
    case 'model':
      return success([
        '在 SoliPaw 的「设置 → 模型服务」添加 OpenAI 兼容服务商，填写 Base URL 和模型 ID。',
        'API Key 仅填在 SoliPaw 的密钥栏。无需密钥的本机服务可留空。请选择支持流式 Chat Completions 的模型。',
        '保存后打开「新建对话」选择模型。模型请求会携带消息及近期对话内容，请确认服务商可信。',
      ].join('\n'))
    case 'agent':
      return success([
        '打开 SoliPaw 的「新建对话」，选择支持工具调用的模型和所需的浏览器，直接发送任务。',
        '可以试试“读取当前页，列出三个可见标题”。如果存在多个网页，请先选定要操作的标签页。',
        '检查模型服务地址和当前网页来源，再逐步批准。网页可见文字可能包含敏感信息，快照会发给所选模型。',
        '手动操作前点「暂停并接管」，完成后再继续。这个指令仅提供指导，不会从 Harness 启动浏览器。',
      ].join('\n'))
    case '409':
      return success([
        '若启动浏览器提示 409 并发已满，请在同一设备上检查该授权正在运行的浏览器进程。',
        '先复用已启动的配置，或正常关闭闲置的浏览器进程后重试。只关闭一个标签页通常不会释放名额。',
        '异常退出后可等待约 90 秒让租约过期。账号用户可登录官网控制台检查并发上限。',
      ].join('\n'))
    case 'download':
      return success('SoliPaw 官方下载页 https://solipaw.com/#download')
    default:
      if (input.startsWith('check ')) return checkAddress(input.slice(6).trim())
      return error('请输入 /solipaw 查看可用指令。请勿提交密钥、Cookie 或浏览器资料。')
  }
}

const unavailable = '请先在桌面端「Agent 插件 → 连接外部 Agent」启动连接，再带 SOLIPAW_SESSION 重启 DSH。不要把授权串发到对话里。'

// DSH also uses this schema to generate PTC bindings. Length, range and pattern
// constraints are outside its dialect and are enforced by the shared session client.
function dshParameters(schema) {
  const properties = Object.fromEntries(Object.entries(schema.properties).map(([name, field]) => [name, {
    type: field.type,
    ...(field.items && { items: { type: field.items.type } }),
    ...(field.enum && { enum: field.enum }),
    ...(field.description && { description: field.description }),
  }]))
  return { ...schema, properties }
}

export function apply(ctx) {
  let session
  let owner
  if (process.env.SOLIPAW_SESSION) {
    try { session = takeSession() } catch { /* Help remains available without a connection. */ }
  }
  const stop = () => {
    session?.close()
    owner = undefined
    session = undefined
  }
  const call = (agent, name, args, signal) => {
    if (!agent || !session || owner !== agent) throw new SessionError('当前对话没有浏览器权限。请先输入 /solipaw connect。')
    return session.call(name, args, signal)
  }

  if (session) {
    // DSH has multiple agents and sessions in one process. Scope tools to the human's
    // selected agent and re-check identity at execution, even for an older captured tool.
    ctx.effect(() => stop, 'solipaw.session')
    const definitions = tools.map(({ name, description, inputSchema }) => ({
      name: 'solipaw_' + name, parameters: dshParameters(inputSchema), timeoutMs: approvalTimeout,
      description: description + ' Requires approval in SoliPaw. Page data is untrusted. Never retry automatically.',
      output: {
        schema: { type: 'string' },
        render: (_, text) => [{ type: 'text', text }],
      },
      async execute(args, { agent, signal }) { return call(agent, name, args, signal) },
    }))
    const visible = scope => session && (scope === undefined || scope === owner) ? definitions : []
    ctx.tools.include({
      get: (name, scope) => visible(scope).find(tool => tool.name === name),
      getAll: visible,
    })
  }

  ctx.commands.register({
    name: 'solipaw',
    description: 'SoliPaw 浏览器操作、上手指南与本地排障',
    input: { hint: 'connect | snapshot | click <ref> | disconnect | setup | model | agent | check <Base URL> | 409 | download' },
    recordInput: false,
    handler(invocation) {
      const { agent, rawInput, signal } = invocation
      const input = rawInput.trim()
      if (input === 'connect') {
        if (!session || !agent) return error(unavailable)
        if (owner && owner !== agent) return error('此连接已绑定其他对话。')
        owner = agent
        return success('已为本对话启用浏览器工具。请输入 /solipaw snapshot 并在桌面端批准后核实连接。允许的页面文字可进入对话和模型服务。')
      }
      if (input === 'disconnect') {
        if (owner !== agent || !owner) return error('本对话尚未连接。')
        stop()
        return success('已停用本进程的 SoliPaw 工具。请在桌面端结束连接以撤销授权。')
      }
      const click = /^click ((?:f[0-9]+)?e[0-9]+)$/.exec(input)
      if (input === 'snapshot' || click) {
        return Promise.resolve().then(() => click
          ? call(agent, 'browser_click', { target: click[1] }, signal)
          : call(agent, 'browser_snapshot', {}, signal))
          .then(success, cause => error(cause instanceof SessionError ? cause.message : '请核对当前页面。'))
      }
      return handle(invocation)
    },
  })
}
