import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import type { BrowserContext, Page } from 'playwright-core'

/**
 * Playwright MCP normally enumerates, observes and switches among all tabs, and can
 * write console logs and downloads. Lend it a view of one page instead. The local
 * emitters never forward popup, console, file chooser or download events. There is
 * deliberately no browser, newPage, or close capability on the context view.
 */
function singlePage(context: BrowserContext, page: Page) {
  const empty = async () => []
  const tab = Object.assign(new EventEmitter(), {
    url: () => page.url(),
    title: () => page.title(),
    consoleMessages: empty, pageErrors: empty, requests: empty,
    mainFrame: () => page.mainFrame(),
    goto: page.goto.bind(page),
    waitForLoadState: page.waitForLoadState.bind(page),
    getByRef: page.getByRef.bind(page),
    getByText: page.getByText.bind(page),
    ariaSnapshotJSON: page.ariaSnapshotJSON.bind(page),
    keyboard: page.keyboard,
    // Used internally by Playwright's settle timer, never exposed as a model tool.
    evaluate: page.evaluate.bind(page),
  })
  return Object.assign(new EventEmitter(), {
    browser: () => null, debugger: context.debugger,
    pages: () => [tab],
  })
}

type CreateConnection = (
  config: Record<string, unknown>,
  getContext: () => Promise<ReturnType<typeof singlePage>>,
) => Promise<Server>

/** Same entry point as @playwright/mcp, using SoliPaw's exact patched Playwright build. */
export async function connectPage(context: BrowserContext, page: Page) {
  const require = createRequire(import.meta.url)
  const { tools } = require('playwright-core/lib/coreBundle') as { tools: { createConnection: CreateConnection } }
  const server = await tools.createConnection({
    browser: { isolated: false }, sharedBrowserContext: true,
    snapshot: { mode: 'none' }, webmcp: false, saveSession: false, codegen: 'none',
    imageResponses: 'omit', outputMode: 'stdout',
    timeouts: { action: 4_000, navigation: 15_000, settle: 200 },
  }, async () => singlePage(context, page))
  const client = new Client({ name: 'solipaw-browser', version: '1' })
  const [left, right] = InMemoryTransport.createLinkedPair()
  const close = async () => { await Promise.allSettled([client.close(), server.close()]) }
  try {
    await server.connect(left)
    await client.connect(right)
  } catch (error) {
    await close()
    throw error
  }
  return {
    close,
    async call(name: string, args: Record<string, unknown>) {
      // Do not race the caller's abort against an in-flight click. Keep the host
      // ownership lock until the browser has actually finished the dispatched step.
      const result = await client.callTool({ name, arguments: { ...args, _meta: { json: true } } })
      if (result.isError || !Array.isArray(result.content) || result.content[0]?.type !== 'text')
        throw new Error('Playwright MCP failed')
      // Never pass through tool diagnostics, tab headers, scripts or event logs.
      if (name === 'browser_snapshot') {
        const snapshot: unknown = JSON.parse(result.content[0].text)?.snapshot
        if (!Array.isArray(snapshot)) throw new Error('Missing snapshot')
        return snapshot
      }
    },
  }
}
