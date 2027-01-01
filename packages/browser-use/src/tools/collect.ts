import { defineTool, invalid } from './define.js'

export const collect = defineTool({
  name: 'browser_collect', permission: 'read', label: '采集表格',
  description: 'Collect the current flat table for local preview and Excel export. For multiple pages set pages (including this page, up to 100) and next to the current next-page link ref. Requires explicit approval. Ends browser access for this turn. Only counts and completion status are returned. Report partial coverage honestly.',
  parameters: ({ int, obj, opt, target }) => obj({ pages: int({ minimum: 1, maximum: 100 }), next: opt(target) }),
  command(input) {
    if ((input.pages > 1) !== (input.next !== undefined)) throw invalid()
    return { args: { ...input }, description: '采集表格' }
  },
})
