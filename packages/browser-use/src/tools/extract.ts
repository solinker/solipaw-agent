import { defineTool } from './define.js'

export const extract = defineTool({
  name: 'browser_extract', permission: 'read', label: '提取页面数据',
  description: 'Read rows (including headers), list items/articles, or text from the approved snapshot. Optional within scopes to a region ref. Use nextOffset to page through these records only. This cannot load more of the site.',
  parameters: ({ int, obj, oneOf, opt, target }) => obj({
    kind: oneOf(['rows', 'items', 'text']),
    within: opt(target),
    offset: opt(int({ minimum: 0, maximum: 24000 })),
    limit: opt(int({ minimum: 1, maximum: 50 })),
  }),
  command: input => ({ args: { ...input }, description: '提取页面数据' }),
})
