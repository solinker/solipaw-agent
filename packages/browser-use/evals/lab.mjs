import { chromium } from 'playwright-core'
import { performance } from 'node:perf_hooks'

// A fresh, non-persistent context for each task. All requests are intercepted, including subresources.
async function fixture(browser, { html, siteSkill }, exercise) {
  const url = siteSkill ? 'https://catalog.example.invalid/fixture' : 'https://lab.example.invalid/fixture'
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false })
  try {
    await context.route('**/*', route => route.request().url() === url
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset=utf-8>' + html })
      : route.abort('blockedbyclient'))
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    await page.goto(url)
    return await exercise(page)
  } finally {
    await context.close()
  }
}

export function localEndpoint(value) {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/v1$/.test(value ?? '')) throw new Error('Expected http://127.0.0.1:<port>/v1')
  const url = new URL(value)
  if (!url.port || url.port === '0' || url.href !== value) throw new Error('Invalid loopback endpoint.')
  return value
}

export function summary(mode, results) {
  const passed = results.filter(result => result.status === 'passed').length
  const waiting = results.filter(result => result.status === 'waiting').length
  const scored = results.length - waiting
  const failed = scored - passed
  return {
    mode, status: failed ? 'failed' : waiting ? 'waiting' : 'passed',
    passed, failed, waiting, successRate: scored ? passed / scored : null,
    coverage: results.length ? scored / results.length : 0,
    results,
  }
}

export async function evaluate(mode, scenarios, run, metadata = {}) {
  const executablePath = process.env.SOLIPAW_TEST_CHROME_EXECUTABLE
  if (!executablePath && !process.argv.includes('--bundled')) {
    console.log(JSON.stringify({ mode, status: 'waiting', reason: 'SOLIPAW_TEST_CHROME_EXECUTABLE unset' }))
    return
  }
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-mock-keychain', '--disable-background-networking'] })
  const results = []
  try {
    for (const scenario of scenarios) {
      const metrics = { id: scenario.id, status: 'passed', modelRequests: 0, totalTokens: null, toolCalls: 0, observationChars: 0 }
      const start = performance.now()
      try {
        await fixture(browser, scenario, page => run(scenario, page, metrics))
      } catch (error) {
        const waiting = ['budget', 'gateway'].includes(metrics.reason)
        metrics.status = waiting ? 'waiting' : 'failed'
        metrics.reason ??= error?.code === 'ERR_ASSERTION' ? 'assertion' : 'execution'
        // The model's raw output and upstream diagnostics never enter the report.
        if (mode === 'scripted-tools') console.error(scenario.id, error)
      }
      metrics.durationMs = Math.round(performance.now() - start)
      results.push(metrics)
    }
    const report = summary(mode, results)
    console.log(JSON.stringify({ ...report, chrome: browser.version(), ...metadata }, null, 2))
    if (report.failed) process.exitCode = 1
  } finally {
    await browser.close()
  }
}
