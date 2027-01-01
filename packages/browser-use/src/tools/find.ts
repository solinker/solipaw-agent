import { defineTool, invalid } from './define.js'

export const find = defineTool({
  name: 'browser_find', permission: 'read', label: '查找页面元素',
  description: 'Find a literal name or text in the last approved snapshot. Use role or within (a region ref) to narrow results. Compare regions before choosing a ref. No new page read.',
  parameters: ({ int, obj, opt, str, target }) => obj({
    query: str({ minLength: 1, maxLength: 200 }),
    role: opt(str({ pattern: '^[a-z][a-z0-9-]{0,60}$' })),
    within: opt(target),
    offset: opt(int({ minimum: 0, maximum: 24000 })),
    limit: opt(int({ minimum: 1, maximum: 50 })),
  }),
  command(input) {
    if (!input.query.trim() || /[\p{Cc}\p{Cf}]/u.test(input.query)) throw invalid()
    return { args: { ...input }, description: '查找页面元素' }
  },
})
