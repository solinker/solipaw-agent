import { defineTool } from './define.js'

export function webURL(value: string) {
  const url = URL.parse(value)
  if (!url || !/^https?:\/\//i.test(value) || url.username || url.password || /[\p{Cc}\\]/u.test(value))
    throw new Error('仅可操作 HTTP 或 HTTPS 网页。')
  return url
}

export const navigate = defineTool({
  name: 'browser_navigate', permission: 'navigate', label: '打开网页',
  description: 'Navigate the selected page to an absolute HTTP(S) URL.',
  parameters: ({ obj, str }) => obj({ url: str({ minLength: 1, maxLength: 4096 }) }),
  command({ url }) {
    const parsed = webURL(url)
    return { args: { url: parsed.href }, description: '打开 ' + parsed.origin }
  },
})
