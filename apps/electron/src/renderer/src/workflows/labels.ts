import type { Workflow, WorkflowResult, WorkflowStep } from '@solipaw/api/desktop'
import { useLocale } from '@/i18n/locale-provider'

export type Profile = { id: string; name: string }
export function identity({ id, revision }: Pick<Workflow, 'id' | 'revision'>) { return { id, revision } }

export function useWorkflowText() {
  const { locale, t } = useLocale()
  const say = (zh: string, en: string) => locale === 'en-US' ? en : zh
  const kinds = {
    open: say('打开网址', 'Open URL'), observe: say('读取页面', 'Read page'), wait: say('等待文字', 'Wait for text'),
    click: say('点击', 'Click'), hover: say('悬停', 'Hover'), type: say('填写', 'Fill'),
    select: say('选择选项', 'Select options'), scroll: say('滚动', 'Scroll'),
  }
  const repeats = {
    once: say('仅一次', 'Once'), hourly: say('每小时', 'Hourly'),
    daily: say('每天', 'Daily'), weekly: say('每周', 'Weekly'),
  }
  const states = {
    running: say('运行中', 'Running'), complete: say('已完成', 'Completed'), stopped: say('已停止', 'Stopped'),
    failed: say('未完成', 'Failed'), interrupted: say('已中断', 'Interrupted'),
  }
  const reasons = {
    browser: say('无法打开目标页面。请检查配置、内核、插件权限和并发授权。', 'Check the profile, kernel, plugin permissions and browser license.'),
    missing: say('未找到匹配的元素，请核对页面和完整的元素名称。', 'No matching element. Check the page and the complete accessible name.'),
    ambiguous: say('目标不唯一或页面快照不完整，已停止操作。', 'The target is ambiguous or the snapshot was truncated.'),
    source: say('当前网页与步骤指定的网站不符。', 'The page does not match the required site.'),
    timeout: say('已达到 15 分钟运行时限。', 'The 15-minute run limit was reached.'),
    uncertain: say('步骤结果未核实。请检查当前页面和插件权限，避免重复提交。', 'Step unverified. Check the page and plugin permissions before repeating anything.'),
  }
  function summary(step: WorkflowStep) {
    const detail = step.kind === 'open' ? step.url : step.kind === 'wait' ? step.text
      : step.kind === 'scroll' ? step.direction === 'up' ? '↑' : '↓'
        : 'role' in step ? step.role + ' “' + step.label + '”' : step.source
    return [kinds[step.kind], detail].filter(Boolean).join(' · ')
  }
  function resultText(result: WorkflowResult) {
    return states[result.status] + ' · ' + say('自第 ' + (result.from + 1) + ' 步起，已核实 ' + result.verified + ' 步',
      'Verified ' + result.verified + ' steps from step ' + (result.from + 1)) + (result.reason ? ' · ' + reasons[result.reason] : '')
  }
  return { say, kinds, repeats, summary, resultText, t, format: (time: number) => new Date(time).toLocaleString(locale) }
}
