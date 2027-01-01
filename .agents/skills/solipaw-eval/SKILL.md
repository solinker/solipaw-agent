---
name: solipaw-eval
description: 用 Solipaw Browser Use Lab 评测浏览器 Agent 的提示词、技能、工具或决策改动，执行任务形态回归、A/B 对照、盲评和消融实验。适合判断改动是否有效，或解读现有评测证据。
---

# Agent 对照评测

只要求方案或解读时保持只读。评测限定在用户指定的版本和数据内，不自动开始改写产品或调参。

## 先确定怎么判定

- 对照[决策表](../../../docs/agent-kernel.md)定位变化。先写出预期行为、主指标、不可退化项、排除条件和重复次数。用虚构页面复现任务形态，另选不应受影响的负对照，例如引用导航指令时直接回答。按实际点击、页面证据、最终答案和格式分别判定。
- A 用未改动的基线，B 用候选。记录版本和未提交差异，保持任务、模型、浏览器、预算、审批策略一致。用独立临时副本或变更前后分别取样，保留相关未跟踪源码，不覆盖用户工作区。缺基线时只报当前结果。
- 多项修改难以归因时逐项移除再测。真实模型在预算内交替顺序重复配对，单次结果标明样本局限。候选只看自然任务和授权内容。主观项用匿名输出盲评，交换顺序后结论相反记平局，客观断言优先。

## 按变化选取 Lab

从仓库根目录运行。先用 `pnpm --filter @solipaw/electron deps` 刷新依赖构建，切换版本后重新构建。下列命令使用[现有 Lab](../../../packages/browser-use/evals/README.md)的隔离无头页面。保留各次独立 JSON 和退出状态，报告写到仓库外的临时目录。

```sh
pnpm exec node packages/browser-use/evals/run.mjs --bundled
pnpm exec node --import tsx packages/browser-use/evals/local-model.mjs --scripted --extended --bundled
pnpm exec node --import tsx packages/browser-use/evals/long-tasks.mjs --bundled
```

依次验证工具及 DOM 行为、Pi 与宿主审批、多页证据和请求上限。使用已安装的 Playwright Chromium 或指定的 `SOLIPAW_TEST_CHROME_EXECUTABLE`。这三组均预设调用顺序，无法衡量模型自主规划。长任务按 id 和 extend 配对，预期在默认上限停止的断言通过只证明限制生效。

真实模型只使用已授权、已准备的本机回环服务和模型。确认 `SOLIPAW_LAB_MODEL_URL` 与 `SOLIPAW_LAB_MODEL_ID` 后，去掉第二条命令的 `--scripted`。不读取桌面凭据、下载模型或自行调用付费服务。缺条件就报告未运行，并完成可用脚本组。按 [AGENTS.md](../../../AGENTS.md) 补齐决策表、提示词和运行时改动要求的测试及证据，明确任何缺口。

## 比较与交付

从仓库根目录将同一模式的两份原始 JSON 交给[配对脚本](scripts/compare.mjs)。例如比较 Pi 请求体字符数，替换实际文件路径。

```sh
pnpm exec node .agents/skills/solipaw-eval/scripts/compare.mjs A.json B.json modelInputChars
```

省略指标只核对结果。脚本检查配对、状态和可比数值，任务内容、预算及审批一致性仍需人工核实。逐组报告通过、失败、等待、成功率与覆盖率，列出退化场景和共同通过样本上的指标变化。网关错误和预算耗尽记 waiting，不计入已评分分母。长任务的 `scriptedChecksPassed` 单列脚本断言通过数，触及上限的未完成任务不参与性能比较。覆盖下降时检查是否漏掉难题。字符数不能换算为 Token，缺用量不可当零。评测下限单独报告，不自行增加合并门槛。

流程参考 [pstack Eval](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/playbooks/eval.md)。
