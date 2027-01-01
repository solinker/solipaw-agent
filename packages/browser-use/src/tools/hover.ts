import { defineTool } from './define.js'

export const hover = defineTool({
  name: 'browser_hover', permission: 'interact', label: '悬停元素',
  description: 'Hover over a target to reveal a menu or tooltip.',
  parameters: ({ obj, target }) => obj({ target }),
  command: ({ target }) => ({ args: { target }, target, description: '悬停元素' }),
})
