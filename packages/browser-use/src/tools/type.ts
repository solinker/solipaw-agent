import { defineTool } from './define.js'

export const typeText = defineTool({
  name: 'browser_type', permission: 'interact', label: '填写文本',
  description: 'Replace the contents of a non-sensitive input without submitting.',
  parameters: ({ obj, str, target }) => obj({ target, text: str({ maxLength: 8000 }) }),
  command: ({ target, text }) => ({ args: { target, text }, target, description: '填写元素' }),
})
