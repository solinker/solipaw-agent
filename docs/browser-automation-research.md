# 浏览器自动化开源方案调研

2026-12-30 · 适用范围为 SoliPaw Electron、Pi Agent Core 和选定的 Playwright 标签页。下文区分已验证的能力和下一步候选。当前插件目录只提供 Pi 浏览器助手。

## 建议先做什么

1. **改进基础快照。** 利用当前 Playwright 版本已有的区域坐标、层级和元素引用，处理列表里多个同名按钮。先用标题、表格行、卡片等结构消歧，仅在仍有歧义时补充可见区域和坐标。动作继续使用有效元素引用。
2. **把局部 OCR 作为第一项可选增强。** 仅在目标文字没有出现在结构化快照中、页面包含图像或 Canvas 时，按需请求局部截图。先用 Tesseract.js 做可重复的本机基线，再用同一批样本测 PaddleOCR.js。UI 只需提供启用、授权、语言包和资源占用信息。
3. **对操作结果做局部比较。** 优先复用已经批准读取的前后两次快照，按目标区域比较选中项、计数、错误提示、加载状态等。页面变了不能单独证明保存成功。结果不明确时停下核对，禁止重放提交。
4. **最后评估视觉目标定位。** 图标和没有标准控件的画布才需要。先做只读候选标记和人工核对，再评估能否可靠映射到当前目标。现有点击工具仍不接受任意坐标。

## 本机试验

[试验脚本](../scripts/experiments/browser-observation/probe.mjs)仅构造虚拟商品卡片和 Canvas，不读取真实浏览器资料，不调用模型。测试机为 macOS、Chrome 159.0.8154.113、playwright-core 1.64.1、Tesseract.js 7.0.0，语言顺序为 eng、chi_sim。

**页面结构。** 三张卡片里都有同名的 Buy 按钮。在 1× 和 2× 两种设备像素比下，按 article 关联到的标题分别为 Amber、Blue、Green。每个按钮都有独立且可解析的引用。两次返回的水平位置都是 8、248、488 CSS 像素。初次实验只验证了底层坐标。后续[浏览器助手](../packages/browser-use/README.md#dom-分析与元素定位)已将区域、列和按需显示的位置接入对话快照，见[定位回归记录](../packages/browser-use/evals/evidence.md)。尚未测量模型对真实页面的点击准确率。

**Canvas。** 以下四行文字均未出现在过滤后的快照里。按已知 Canvas 区域分别截取 240×50 和 480×100 像素的位图，用本地 OCR 单行模式识别。仅在计分时去除空白。

| 原文 | 1× 原始识别 | 2× 原始识别 | 观察 |
| --- | --- | --- | --- |
| USD 19.90 | USD 19.90 | USD 19.90 | 小数点保留 |
| 库存 42 件 | 库存 42 件 | 库存 42 件 | 汉字与数字混排可读 |
| 加入购物车 | 加 入 购物 车 | 加 入 购物 车 | 额外空格 |
| A0B8-I1O0 | A0BB100 | A0B8-1100 | 11px 灰色编号，两次均错 |

前 3 行为 18px 黑字。8 个裁片中 6 个去空白后匹配，样本只有 4 种文字，且裁片位置已知。不能据此推断整页检测、真实站点或不同字体的准确率。尤其不能自动用 OCR 猜测的编号选择订单或商品。可见文本、元素上下文和截图证据不一致时需要重新观察或人工核对。

## 选型与复用边界

| 项目与上游入口 | 可复用的具体能力 | 在 SoliPaw 中的处理建议 |
| --- | --- | --- |
| [Playwright](https://playwright.dev/docs/api/class-locator#locator-aria-snapshot-json) · [Apache-2.0](https://github.com/microsoft/playwright/blob/main/LICENSE) | AI 快照可返回 ref 和以视口 CSS 像素表示的 box，[截图接口](https://playwright.dev/docs/api/class-page#page-screenshot)可限定区域和遮挡控件 | 已有依赖。优先在同一批准的观察中取得结构和位置，保留快照过滤、截断提示及引用失效检查。不要在模型持有引用时额外运行一次会更新引用的局部快照 |
| [pi-browser-harness](https://github.com/amankumarsingh77/pi-browser-harness) · MIT | Pi 社区的引用、坐标和可选截图组合，滚动或重排后重新解析目标 | 借鉴工具输出。其直接 CDP、脚本执行和网络访问超出当前单页授权范围，避免整包加载 |
| [Browser Use Pi](https://github.com/browser-use/browser-use-pi) · MIT | TypeScript 浏览器 Agent，使用持久执行环境和 CDP | [仓库已有兼容性实验](../scripts/experiments/browser-use-pi/README.md)验证了选页、接管与取消。它引入另一套执行环境，只作对照。此前实验的安装目录大小不能当成安装包增量 |
| [Stagehand observe](https://docs.stagehand.dev/v3/basics/observe) · [MIT](https://github.com/browserbase/stagehand) | 先发现候选动作，再验证或执行 | 借鉴候选目标的结构。避免额外引入一套大模型决策、凭据或自动执行循环 |
| [agent-browser](https://agent-browser.dev/diffing) · [Apache-2.0](https://github.com/vercel-labs/agent-browser) | 按区域比较可访问性快照和截图 | 在本机对比已过滤的结构，忽略引用重编号、时钟等噪声，保留业务变化。无需另起浏览器守护进程 |
| [Tesseract.js](https://github.com/naptha/tesseract.js) · Apache-2.0 | Node.js/WASM、本地语言包、[区域识别和词框](https://github.com/naptha/tesseract.js/blob/master/docs/api.md) | 本次已实测。复用工作线程，固定[本地语言资源](https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md)，避免首次识别静默联网 |
| [PaddleOCR.js](https://github.com/PaddlePaddle/PaddleOCR/blob/main/paddleocr-js/packages/core/README.md) · [Apache-2.0](https://github.com/PaddlePaddle/PaddleOCR) | 官方浏览器 SDK，支持检测、识别、Worker、OpenCV.js 和 ONNX Runtime Web | 中文、多行小字候选。先在隔离环境验证本地模型、WASM 路径、内容安全策略、启动时间和内存，避免向目标网页注入 SDK。尚未实测精度 |
| [RapidOCR](https://github.com/RapidAI/RapidOCR) · Apache-2.0 与 [Pi OCR Local](https://pi.dev/packages/%40zegging/pi-ocr-local?page=47&type=extension) · MIT | ONNX 等多种推理后端，Pi 社区示例展示按需拉起和空闲退出的本地 OCR 进程 | 可对比独立本机推理进程的资源释放和隔离。Pi 示例需要 Python 和模型准备，无法直接导入桌面目录 |
| [Midscene.js](https://github.com/web-infra-dev/midscene) · MIT | [视觉定位与断言](https://www.midscenejs.com/reference/)可返回截图像素中的目标位置 | 只评估定位与核验。按裁剪原点和实际图像比例转成 CSS 像素，再验证目标。模型只返回点时不能把推测出的矩形当成控件尺寸 |
| [Microsoft OmniParser](https://github.com/microsoft/OmniParser) | 图标检测及描述，适合纯视觉对照 | [模型卡](https://huggingface.co/microsoft/OmniParser-v2.0)标明原 icon_detect 为 AGPL-3.0，icon_detect_v3 及图标描述权重为 MIT。要分别核对选用的代码、推理依赖与权重，暂不随桌面端分发 |

表中许可证来自上游项目或 npm 包声明，模型及依赖需要单独核对。除本机试验和注明的仓库既有实验外，其余均为资料调研。没有把候选工具注册到产品，也未测试外部模型调用。

## 接入时守住的边界

- [当前适配层](../packages/browser-use/src/drivers/playwright.ts)只借出单页能力并关闭图片响应。截图读取要与文本读取独立授权。当前页批准范围不得自动扩展到其他标签、嵌入框架、输入值或远程视觉服务。无法可靠遮挡敏感区域时放弃该次识别。
- 局部截图和识别结果绑定标签页、当前观察和区域。滚动、导航、重排、切换标签或接管后丢弃过期位置。优先将识别结果与当前有效的 ref 关联，点击前由[宿主](../apps/electron/src/core/agent/browser-task.ts)再次核对权限和目标。页面文字和图像都是不可信数据。
- 本机 OCR 默认只返回必要文字和定位证据。将文字发给对话模型仍属于数据传递。使用远程视觉服务前另行说明接收方、发送区域与费用。截图不进入普通日志、聊天历史或工作流导出。
- 后续用同一固定任务集对比基础快照、增加结构信息、增加 OCR 和增加视觉定位。涵盖相邻同名按钮、重排、滚动、浮层、长列表、跨域框架、缩放、敏感输入和重复提交。分别记录目标匹配、误点、拒绝或接管、完成率、耗时、内存和模型输入量。越权读取、误提交和自动重放单独判失败。

## 复现

仓库根目录先运行 `pnpm --filter @solipaw/browser-use build`。提供普通 Chrome 的路径，测试只以无头模式运行。仅验证结构时执行第一条 node 命令即可。比较 OCR 时将依赖安装在独立临时目录，脚本只读取该目录的语言包。

```sh
export SOLIPAW_TEST_CHROME_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
node scripts/experiments/browser-observation/probe.mjs
ocr_dir="$(mktemp -d)"
npm install --prefix "$ocr_dir" --ignore-scripts --no-audit --no-fund --no-save --package-lock=false tesseract.js@7.0.0 @tesseract.js-data/eng@1.0.0 @tesseract.js-data/chi_sim@1.0.0
node scripts/experiments/browser-observation/probe.mjs "$ocr_dir"
```
