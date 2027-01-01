import { instructions, takeSession, tools } from '../../packages/mcp-server/src/session.js'

/** Local Pi extension. Only the desktop owns the Playwright page and its authorization. */
export default function activate(pi) {
  if (!process.env.SOLIPAW_SESSION) return
  const session = takeSession()
  pi.on('session_shutdown', session.close)
  for (const { name, description, inputSchema } of tools) {
    pi.registerTool({
      name: 'solipaw_' + name,
      label: 'SoliPaw · ' + name,
      description,
      parameters: inputSchema,
      promptGuidelines: [instructions],
      exposure: 'model-only',
      executionMode: 'sequential',
      replay: 'never',
      async execute(_id, args, signal) {
        const text = await session.call(name, args, signal)
        return { content: [{ type: 'text', text }], details: undefined }
      },
    })
  }
}
