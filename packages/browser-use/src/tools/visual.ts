import { defineTool } from './define.js'

const id = { pattern: '^v[1-9][0-9]{0,9}$', maxLength: 11, description: 'Exact visual ref from the current approved snapshot.' }

export const screenshot = defineTool({
  name: 'browser_screenshot', permission: 'screenshot', label: '发送局部截图',
  description: 'Request separate approval to send the visible image or canvas at a visual ref to the selected vision model. Only for visual evidence unavailable as text.',
  parameters: ({ obj, str }) => obj({ target: str(id) }),
  command: ({ target }) => ({ args: { target }, description: '发送局部截图' }),
})

export const ocr = defineTool({
  name: 'browser_ocr', permission: 'ocr', label: '本机识别图片文字',
  description: 'Request separate approval to recognize English or Chinese text locally from a visual ref. Only the OCR text and confidence are shared with the model. Do not guess identifiers.',
  parameters: ({ obj, str }) => obj({ target: str(id) }),
  command: ({ target }) => ({ args: { target }, description: '本机识别图片文字' }),
})
