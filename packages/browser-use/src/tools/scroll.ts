import { defineTool } from './define.js'

export const scroll = defineTool({
  name: 'browser_scroll', permission: 'interact', label: '滚动页面',
  description: 'Press PageUp or PageDown in the selected page.',
  parameters: ({ obj, oneOf }) => obj({ direction: oneOf(['up', 'down']) }),
  command: ({ direction }) => ({
    name: 'browser_press_key', args: { key: direction === 'up' ? 'PageUp' : 'PageDown' },
    description: direction === 'up' ? '向上滚动一页' : '向下滚动一页',
  }),
})
