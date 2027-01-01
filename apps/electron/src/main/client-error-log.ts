import type { ClientErrorReport } from '@solipaw/api/desktop/bridge'
import type { Logger } from './logger'

const SOURCES = new Set<ClientErrorReport['source']>(['boundary', 'window', 'rejection'])
/** 一分钟内最多记这么多条，同一个错误一分钟内只记一次：界面卡在重复出错时不把日志灌满。 */
const MAX_PER_MINUTE = 20
const WINDOW_MS = 60_000

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : undefined)

/** 页面的错误报告：核对形状、裁剪长度（日志一行只留 2000 字），只留结构字段。 */
export function parseClientError(input: unknown): ClientErrorReport | undefined {
  if (!input || typeof input !== 'object') return undefined
  const raw = input as Record<string, unknown>
  const source = raw.source as ClientErrorReport['source']
  const area = text(raw.area, 60)
  const name = text(raw.name, 80)
  const message = text(raw.message, 300)
  const route = text(raw.route, 200)
  if (!SOURCES.has(source) || !area || !name || message === undefined || route === undefined) return undefined
  const context: Record<string, string | number | boolean> = {}
  if (raw.context && typeof raw.context === 'object')
    for (const [key, value] of Object.entries(raw.context as Record<string, unknown>).slice(0, 20)) {
      if (typeof value === 'string') context[key.slice(0, 40)] = value.slice(0, 120)
      else if (typeof value === 'number' || typeof value === 'boolean') context[key.slice(0, 40)] = value
    }
  const stack = text(raw.stack, 500)
  const componentStack = text(raw.componentStack, 500)
  const digest = text(raw.digest, 40)
  return { source, area, name, message, route, context, ...(stack ? { stack } : {}), ...(componentStack ? { componentStack } : {}), ...(digest ? { digest } : {}) }
}

/** 写进 `main.log` 的 `renderer.error`；`now` 供测试。 */
export function createClientErrorLog(log: Logger, now: () => number = Date.now) {
  const recent = new Map<string, number>()
  let windowStart = 0
  let count = 0
  return (input: unknown) => {
    const report = parseClientError(input)
    if (!report) return
    const at = now()
    if (at - windowStart > WINDOW_MS) {
      windowStart = at
      count = 0
      for (const [key, seen] of recent) if (at - seen > WINDOW_MS) recent.delete(key)
    }
    const key = `${report.area}|${report.name}|${report.message}|${report.componentStack?.slice(0, 120) ?? ''}`
    if (count >= MAX_PER_MINUTE || (recent.get(key) ?? -Infinity) > at - WINDOW_MS) return
    recent.set(key, at)
    count += 1
    log('error', 'renderer.error', JSON.stringify(report).slice(0, 1990))
  }
}
