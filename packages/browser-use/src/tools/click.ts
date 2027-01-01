import { defineTool } from './define.js'

export const click = defineTool({
  name: 'browser_click', permission: 'interact', label: '点击元素',
  description: 'Click an element from the latest snapshot.',
  parameters: ({ obj, target }) => obj({ target }),
  command: ({ target }) => ({ args: { target }, target, description: '点击元素' }),
})
