#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { instructions, SessionError, takeSession, tools } from './session.js'

async function main() {
  const session = takeSession()
  const server = new Server({ name: 'solipaw', version: '0.1.0' }, { capabilities: { tools: {} }, instructions })
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }))
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    try {
      const text = await session.call(params.name, params.arguments ?? {}, signal)
      return { content: [{ type: 'text', text }] }
    } catch (error) {
      const text = error instanceof SessionError ? error.message : 'SoliPaw 请求失败，请核对当前页面。'
      return { isError: true, content: [{ type: 'text', text }] }
    }
  })

  // The SDK does not listen for EOF itself. Cancel outstanding approvals on client disconnect.
  const shutdown = () => {
    session.close()
    void server.close().catch(() => { process.exitCode = 1 })
  }
  server.onclose = session.close
  process.stdin.once('end', shutdown)
  process.stdin.once('error', shutdown)
  process.stdout.once('error', shutdown)
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
  await server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 256 * 1024 }))
}

main().catch(error => {
  console.error(error instanceof SessionError ? error.message : 'SoliPaw MCP 启动失败。')
  process.exitCode = 1
})
