import { defineTool } from './define.js'

export const selectOption = defineTool({
  name: 'browser_select_option', permission: 'interact', label: '选择选项',
  description: 'Select one or more visible option labels in a dropdown.',
  parameters: ({ arr, obj, str, target }) => obj({ target, values: arr(str({ maxLength: 500 }), { minItems: 1, maxItems: 50 }) }),
  command: ({ target, values }) => ({ args: { target, values: [...values] }, target, description: '选择选项' }),
})
