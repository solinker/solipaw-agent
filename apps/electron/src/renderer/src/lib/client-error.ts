import type { ClientErrorReport } from '@solipaw/api/desktop/bridge'

// 仅记录当前的功能区域，避免带上查询参数、配置或会话标识。
function routeOf() {
  const section = window.location.hash.split(/[/?]/)[1]
  return '/' + (section && /^[a-z]+$/.test(section) ? section : '')
}

const asError = (value: unknown): { name: string; message: string; stack?: string } => {
  if (value instanceof Error) return { name: value.name, message: value.message, ...(value.stack ? { stack: value.stack } : {}) }
  return { name: 'NonError', message: typeof value === 'string' ? value : (() => { try { return JSON.stringify(value) ?? String(value) } catch { return String(value) } })() }
}

export function createReport({ source, area, error }: {
  source: ClientErrorReport['source']
  area: string
  error: unknown
}): ClientErrorReport {
  const { name, message, stack } = asError(error)
  return { source, area, name, message: message.slice(0, 300), route: routeOf(), ...(stack ? { stack: stack.slice(0, 500) } : {}) }
}

export function reportClientError(report: ClientErrorReport) {
  if (report.name === 'AbortError' || /ResizeObserver loop/i.test(report.message)) return
  try { window.solipaw.reportError(report) } catch { /* No further reporting on an unavailable bridge. */ }
}

export function installWindowErrorReporting(): () => void {
  const handle = (error: unknown, source: ClientErrorReport['source']) =>
    reportClientError(createReport({ source, area: 'window', error }))
  const onError = (event: ErrorEvent) => handle(event.error ?? event.message, 'window')
  const onRejection = (event: PromiseRejectionEvent) => handle(event.reason, 'rejection')
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)
  return () => {
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onRejection)
  }
}
