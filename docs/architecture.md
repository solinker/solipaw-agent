# 指纹浏览器架构

## 应用边界

- [Electron](../apps/electron/src/) 包含主进程、preload、Core 和本地 Renderer。主进程管理窗口、更新和 Core 进程。工作台通过 [preload 和 MessagePort](../packages/api/src/desktop/bridge.ts) 调用 Core，提供配置、代理、扩展、对话和设置页面。内核的启动和关闭由[浏览器引擎](../packages/engine/src/browser/launch.ts)负责。
- [Site](../apps/site/) 是独立的 GitHub Pages 静态官网，资源使用相对路径。下载和历史版本直达 GitHub Releases。官网不读取登录状态，账号入口指向 Cloud。
- [Cloud](../apps/cloud/src/) 承载登录注册、桌面授权交接、用户控制台、内核启动页和 [API](../apps/cloud/src/services/rpc/router.ts)。登录后的 `/dashboard` 展示当前用户的账号、并发授权和设备信息。指纹配置等工作台路由只在 Electron 内部使用。
- [Admin](../apps/cloud/admin/src/server/gateway.ts) 是单独运行的内部应用，使用 Cloud 的管理接口维护账号、内核、GPU 目录和桌面更新策略。管理会话和用户会话相互隔离。公开站点的发布包不包含这个应用。

## 公开下载

- [桌面发布](../apps/electron/scripts/publish-github.mjs)将校验后的安装包、差分文件和 `desktop.json` 附到 `desktop-v<版本>` 标签。Cloud 只读取公开清单并按更新策略生成每个平台的 YAML。下载地址固定到该次发布，更新到一半时新版本上线不会改变下载目标。
- [内核服务](../apps/cloud/src/services/browser-kernels.ts)根据后台启用的平台、里程碑与详细版本核对 GitHub 清单。桌面端使用相同的[内核发布规则](../packages/contracts/src/browser-kernel-release.ts)拼出附件地址，校验大小和 SHA-256 后再安装。公开下载不改变启动授权。
- 公开发布不接触私有存储。Cloud 只将浏览器资料同步和扩展上传写入私有 S3 兼容存储。

## 数据与升级

配置元数据和浏览器资料分别持久化。正在占用的资料在关闭前不可清理或替换。跨设备按[配置租约](../packages/api/src/server/fingerprint-leases.ts)和[快照版本](../packages/api/src/server/fingerprint-snapshots.ts)核对上传与恢复。对象存储保存扩展包与加密快照。上传校验单个文件的大小、摘要、归属与版本，[临时对象清理](../apps/cloud/src/services/business/object-upload.ts)负责回收失败和未引用的上传。Cloud 不维护账号空间用量或积分。

本机沿用 `core/browser.db` 和既有用户资料目录。Cloud 沿用 PostgreSQL 版本链，升级前检查[数据库准入](../apps/cloud/src/services/database-schema.ts)。桌面契约版本和最低兼容版本以[桌面桥](../packages/api/src/desktop/bridge.ts)为准。

## 桌面工作台

生产入口是独立应用分区中的 `solipaw-app://workbench/index.html`，路由位于 URL 片段中。服务地址 `SOLIPAW_WEB_URL` 用于云 API、授权和更新策略。外部账号页面通过系统浏览器打开，没有工作台端口。启动窗口只使用窗口控制接口。

- [工作空间](../apps/electron/src/core/workspace/workspace.ts)选择本地或账号下的云资源。新用户可直接跳过登录。首次登录默认为云端，随后记住账号的选择。切换时重新挂载业务页面，账号失效时锁住旧的云端页面，防止误写。登录不会自动上传本机记录。
- 本地配置、标签、代理和扩展元数据按记录保存到现有 SQLite 的 `key_values` 表，敏感凭据使用独立的 `localBrowser` 加密作用域。资料目录位于 `local/profiles`，扩展原件位于 `local/packages`。可重新生成的解包缓存可单独清理。
- 对话分组、草稿及所选浏览器和配置按工作空间保存在本机。删除分组会保留其中的对话。切换工作空间后原有草稿写入请求失效。
- 云端配置仍使用原有的设备占用和快照协议。本机环境不会申请云端配置占用或上传资料。随包 m159 模板只用于无内核时编辑本机配置，真正启动时仍需安装、校验并满足内核授权要求。

## 本地模型与 Pi 对话

[公共模型目录](ai-catalog.md)由 Admin 维护草稿，Cloud 发布签名快照。Electron Core 验签后缓存，离线时读取最近有效目录或随包模板。目录更新不修改已保存的用户连接。

[对话界面](../apps/electron/src/renderer/src/chat/new-conversation.tsx)使用 [assistant-ui](https://www.assistant-ui.com/docs/runtimes/custom/external-store) 的 ExternalStoreRuntime、对话线程、消息、输入框和操作按钮。Renderer 通过 [chat](../packages/api/src/desktop/chat.ts) 与 [models](../packages/api/src/desktop/models.ts) 契约访问 Core，生产界面的网络策略继续使用 `connect-src 'none'`。

[服务商配置](../apps/electron/src/core/ai/providers.ts)按工作空间保存。SQLite 的 `secrets` 表保存加密的 Key，密文绑定工作空间、服务商 ID、接口协议和地址。系统加密不可用时不保存明文密钥。修改地址或协议后需要显式更换或清除原有密钥，旧对话须重新选择目标。服务商列表只返回密钥和授权状态。配置、系统提示词和消息正文使用普通本机存储，不具备凭据的加密保护。

[请求层](../apps/electron/src/core/ai/transport.ts)按用户保存的协议直连 Chat Completions、Responses、Anthropic Messages 或 Gemini API。请求不转发环境变量中的凭据，不自动重试或跟随重定向。设置中的连接测试使用所选协议的非流式接口。实际对话统一由 [Pi Agent Core 和 Pi AI](../packages/agent-core/src/pi.ts) 驱动。普通消息按插件权限和模型能力提供读取和导航工具的声明，模型可直接流式回复文字。停用浏览器插件或重新生成文字回复时不提供浏览器工具。每次发送根据 SQLite 历史构建新的 Pi 轮次，原始工具记录、审批凭证和中间模型输出不作为历史消息保存。

[对话记录](../apps/electron/src/core/ai/conversations.ts)复用既有 SQLite 草稿与分组，消息逐条保存。发送前在同一事务中写入用户消息和待生成回复。重试替换最后一条助手回复。较长会话保留完整本机历史，请求按最近问答对截取最多 128,000 个 UTF-16 代码单元，服务商的上下文限制仍然生效。[生成任务](../apps/electron/src/core/ai/chat-runs.ts)按会话互斥，切换对话可保留普通文字任务，浏览器任务会停止。进入设置、切换工作空间或关闭应用时中止生成并保留已收到的内容。进程异常退出后保留最近一次写入的部分回复，不自动重发。

[OpenRouter 授权](../apps/electron/src/core/ai/openrouter-auth.ts)使用系统浏览器和随机回环回调。Core 生成 PKCE 校验值并直接向 OpenRouter 兑换密钥。渲染进程只能使用绑定工作空间和官方端点的短期凭证进行连接测试、获取模型或保存。浏览器助手在提交任务前复核当前目录中的工具调用能力，明确标记不支持工具的模型仅允许普通对话。

## 浏览器插件与控制权

[对话浏览器选择器](../apps/electron/src/renderer/src/chat/browser-picker.tsx)把浏览器与内置配置分开。默认配置为每个对话保留独立的本机 m159 资料目录。可用目标还包括已保存的 m159 配置、[本地浏览器](../apps/electron/src/core/browsers/chat-browsers.ts)和 [AdsPower、比特浏览器](../apps/electron/src/core/browsers/chat-providers.ts)的 Chromium 环境。Chrome、Edge 和 Chromium 按工作空间在 `chat-browsers` 下使用独立资料目录，保留登录状态。第三方连接只接受本机回环服务和调试地址。API 密钥按工作空间、连接、服务商与地址加密保存。升级时仅为原账号一次性导入可识别的连接，保留源文件。切换工作空间会关闭独立窗口并断开第三方连接，第三方窗口仍由原服务管理。

[浏览器助手](../apps/electron/src/core/agent/browser-task.ts)在模型首次请求可用工具时才连接浏览器。只读核对中断任务时同样等待模型调用，首步只提供页面快照。模型与宿主各自的职责见[对话决策表](agent-kernel.md#2-模型用户和程序各决定什么)。只有实际启动浏览器任务的回复才会记录浏览器标记并禁止重试。Core 按工作空间和配置互斥，绑定对话与具体 Page。多标签页使用有时效的选择请求，后续轮次优先复用原页。关闭页面会取消当前任务。会话结束释放工具与操作锁，不主动关闭浏览器，也不会重复申请进程名额。

[Browser Use 独立插件](../packages/browser-use/README.md)在现有 Pi 循环中按需提供八个基础工具和五个内置对话扩展工具。插件负责工具可用性、单页观察、引用失效和动作后复查，使用进程内 Playwright MCP。Core 负责选页、审批、接管和锁的生命周期。普通对话第一步的网页导航按插件权限直接执行。其余步骤默认逐次确认，绑定对话、回复和一次性请求。[本轮授权](plugins.md#本轮授权)只存在当前任务内存中。用户可以允许同页的后续文字快照、等待与读取，或允许特定的连续翻页。同页授权遇到导航失效。接管会等已发出的单步结束，释放与浏览器镜像共享的操作锁，撤销旧的确认和元素引用。恢复后先重新观察。未获得最新快照时，不把模型生成的结论作为任务结果返回。快照能证明观察发生过，无法证明业务结论正确。

[分页目标分析](../packages/browser-use/src/observation/pagination.ts)从实际文档和链接推导唯一递增地址，审批后复查。Core 保存[本轮授权状态](../apps/electron/src/core/agent/pagination-grant.ts)，每次只准一次导航及一次对应目的地的复查。授权翻页直接导航，避免触发 DOM 点击处理器。普通批准保持点击语义。重定向、跳页、权限变化和接管都不能扩大授权。工具参数无法设置这些授权。工作流录制按实际导航处理，回放不继承授权。

内置对话和只读恢复在已批准的观察范围内安装[变化监听](../packages/browser-use/src/verification/freshness.ts)。交付前仅获取是否仍有效的本地判断。观察已过期或无法验证时不发布模型结论。持久化的检查点只增加翻页计数和过期标记，不保存导航目标、授权 ID 或页面内容。

[内置技能](../packages/browser-use/skills/)由插件根据工具权限、已观察的页面结构和任务状态组合。查找和提取复用已授权的结构化快照。可选的本机 OCR 与局部截图使用独立审批和单次观察内的视觉引用。外部客户端和工作流仍只使用八个基础工具。上下文投影会裁剪旧工具输出、去掉过期图像，保留用户问题、调用配对和最新观察。聊天记录只额外保存阶段状态和计数。原始快照、图像与元素引用不写入对话数据库。

普通浏览器对话在同一标签页跨页时，插件从已批准的快照生成[历史页面摘要](../packages/browser-use/src/context/pages.ts)，保留表格顺序、名称、状态和截断提示。摘要仍按不可信网页内容处理。来源以站点显示，路径和查询串只用于本轮去重计算。旧摘要在上下文不足时仍可能被省略。

每轮默认最多 16 次模型请求。已读取至少 3 个不同地址且剩余 1 至 4 次请求时，普通对话的文字快照确认框提供一次追加 8 次请求的选项。用户需勾选并批准这次读取，单轮总上限为 24 次。只读核对、外部客户端和工作流不能追加。最后一次请求留给结果交付。5 分钟的时间限制与连续三轮工具调用失败时提前停止的规则保持不变。每个模型响应最多执行一次工具调用。动作结束后插件会另行申请读取页面用于核实结果。拒绝读取不会撤销已执行的动作。浏览器回复显示已完成的读取和操作次数，不能使用文字消息的重新生成入口重放操作。插件只接收宿主选择的 Page 和操作回调。用户输入、模型生成、网页内容、第三方代码均不能自行授予浏览器控制权。默认不扫描第三方扩展。

## 本机任务数据

[Task Data](../packages/task-data/README.md)提供有界字符串表、来源页序、双表关联、筛选、稳定排序和分组统计。它是无运行时依赖的本机计算库。浏览器插件从已批准的[过滤记录](../packages/browser-use/src/observation/table.ts)中提取一张完整表格。[采集过程](../packages/browser-use/src/collection.ts)复用现有导航、逐页复查和授权撤销，单独限制为含当前页最多 100 页。批量采集内部页面不进入普通跨页上下文、工作流录制或聊天历史，采集后收回本轮浏览器工具。

### Dataset Registry

[数据集注册表](../apps/electron/src/core/agent/dataset-registry.ts)由 Electron 宿主持有。[静态装配](../apps/electron/src/core/core.ts)为每个来源绑定插件 ID 和读取权限，只把相应的发布接口交给该插件的桌面绑定。注册表接收非空的 TaskTable，为发布时的内容分配独立随机 ID，按工作空间、对话、来源插件记录归属。对话工具发布的数据还要绑定发布回复。同一回复中不同来源可以并存。每个来源在该回复中只能有一份有效表格。

注册表不读取对话历史。表格序号按本次工作空间会话内各对话的发布顺序分配，只作展示。所有来源合计最多保留 8 份，发布后最多 30 分钟，读取不会续期。每次列举、读取和交付都检查来源权限。清除、过期、淘汰和来源插件授权变更会同步清除依赖该数据集的结果。删除对话清理对应数据，工作空间切换和退出清空所有数据集。

[浏览器采集服务](../apps/electron/src/core/agent/table-collection.ts)在完成前独占已核验的页面。正常结束或中断时一次性发布完整页，部分结果带有标记，迟到的回调不能继续写入。只有统计和状态进入 SQLite。手动预览的 `chat.taskTableSources` 只列同一对话中浏览器来源的其他可用表格。Renderer 在用户选择关联表后读取第二份数据。[预览](../apps/electron/src/renderer/src/chat/table-view.ts)和 Excel 导出共享同一份计算结果，下载前重新核验每个数据源的有效期和归属。分析规则和派生数据不持久化。见[表格使用说明](table-export.md)。此能力不改变通用推理循环、请求数或时间上限。

### File Tools

[文件工具](../packages/file-tools/README.md) 作为本机来源加入内置插件目录。宿主只向 Pi 传递实现对话绑定的插件。文件工具没有模型调用入口，工作台通过[专用接口](../apps/electron/src/core/router/files.ts)提供用户选择的字节。解析在本机完成，预览和导入前后复核授权与工作空间。导入动作不会启动模型或浏览器。

`registerLocal` 将本机导入直接绑定到对话。同一对话可以有多份文件表格，不需要生成助手回复。本机来源只能凭已发布的 `datasetId` 逐轮授权，不接受 `currentPluginId` 预授权。文件列表、预览和清除接口也会检查来源，不能用于读取或删除浏览器数据。用户选定的数据可由 Data Tools 与网页采集结果进行双表关联。

### Data Tools

[Data Tools](../packages/data-tools/README.md) 独立注册为 `solipaw.data`。它与手动预览共用 Task Data 的查询、关联和汇总计算。插件通过[窄接口](../packages/data-tools/src/types.ts)获取授权范围内的来源，既不启动浏览器，也不访问 SQLite 或文件系统。Browser Use 将整页提交给宿主，采集结束后由宿主让已获本轮授权的新表可见。两个插件共用同一个 Pi 循环和请求预算。

[数据绑定](../apps/electron/src/core/agent/data.ts)检查工作空间、对话、来源、目录版本和权限。`chat.dataSources` 仅返回可读数据集的 ID、来源插件、序号、维度、时间及完整性。`chat.send.dataAccess` 通过 `datasetIds` 精确选择已有数据，通过可选的 `currentPluginId` 选择本轮指定来源的新表。选择只对本轮生效，不能继承到替代数据集。模型通过临时别名操作表格，可收到列名、维度和有限的分组统计。来源键和整表明细不随数据工具结果发送。模型的最终文字仍作为普通对话保存。

核验通过后，宿主通过[预览缓存](../apps/electron/src/core/agent/data-views.ts)保留每个回复的最后一份结果，最多 8 份。对话记录只附加维度、结果类型、完整性和导出准备状态。`chat.dataView` 重新检查归属、来源和授权，`chat.discardDataView` 只删除派生结果。清除来源同步清除依赖它的预览。派生表不会自动成为下轮数据源。

## 插件、外部连接和工作流

[官方插件目录](plugins.md)来自 Core 的静态注册列表，工作空间的开关与权限保存在 SQLite 的 key_values。每轮对话由[宿主](../apps/electron/src/core/agent/host.ts)创建插件实例，[通用内核](../packages/agent-core/src/plugins.ts)按需激活并管理工具和生命周期。Renderer 负责所有界面。聊天记录保存已激活的插件 ID，旧版浏览器标记在启动时一次性转换。浏览器动作发给驱动前同步保存待核对状态，中断后提醒用户只读核对。宿主在打开配置前检查插件状态，在提供模型工具和实际执行时再次检查权限。中断核对只开放快照和等待。权限变化会停用正在使用插件的任务。已保存脚本和对话保留。

[外部客户端](../integrations/README.md)通过 stdio 或独立宿主扩展调用同一套浏览器工具。用户主动连接后，[Core](../apps/electron/src/core/agent/external.ts)在 127.0.0.1 随机端口上短时提供一个工具入口。授权只通过发起窗口的事件流交付，不能用于枚举配置、访问密钥、切换页面或直接发送 CDP 指令。获得临时授权串的本机进程都可以提出请求。桌面端逐步审批，外部 Agent 和工作流都不沿用对话中的读取授权。关闭目标页、离开连接页、撤销权限或超时会关闭本机服务。

[工作流](workflows.md)保存的是版本化的声明式步骤。对话中的操作草稿只存在于内存。导出不包含本机配置 ID、运行输入和调度信息。回放根据新快照解析唯一目标，每步运行后记录检查进度。定时调度只提醒当前工作空间内的到期任务。确认运行前不会自动启动浏览器或执行操作。

## 内核并发授权

[Electron Core](../apps/electron/src/core/browsers/launch-key.ts) 在用户启动新进程时申请一次性 Key。V2 内核读取与摘要完全一致的配置原文，直接申请签名租约，验证通过后才创建会话，随后自己续租和释放。此路径不调用旧签票 RPC。未声明在线租约的历史内核及 Firefox 沿用各自的配置签票流程。

[Cloud 授权服务](../apps/cloud/src/services/browser-licenses.ts) 按授权和系统标识串行处理名额变动。账号的长期授权记录、60 秒一次性启动 Key、90 秒在线租约分别管理。PostgreSQL 存储凭据的带密钥摘要，签名私钥只在 Cloud。跨设备的资料目录同步占用仍由配置租约单独控制。详见[联调和部署](operations.md#m159-启动授权)。
