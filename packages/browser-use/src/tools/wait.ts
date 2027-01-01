import { defineTool, invalid } from './define.js'

export const waitFor = defineTool({
  name: 'browser_wait_for', permission: 'read', label: '等待文字出现',
  description: 'Wait for visible text in the current tab for up to ten seconds.',
  parameters: ({ int, obj, opt, str }) => obj({ text: str({ minLength: 1, maxLength: 200 }), timeoutMs: opt(int({ minimum: 100, maximum: 10000 })) }),
  command({ text, timeoutMs }) {
    if (!text.trim() || /[\p{Cc}\p{Cf}]/u.test(text)) throw invalid()
    return { args: { text, time: (timeoutMs ?? 4000) / 1000 }, description: '等待文字出现' }
  },
})
