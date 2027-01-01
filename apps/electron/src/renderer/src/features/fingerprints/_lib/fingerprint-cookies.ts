import {
  FingerprintCookieError,
  detectFingerprintCookieFormat,
  mergeFingerprintCookies,
  parseFingerprintCookies,
  type FingerprintCookie,
  type FingerprintCookieChange,
  type FingerprintCookieFormat,
  type ParsedFingerprintCookies,
} from '@solipaw/contracts'

/**
 * 编辑器里 Cookie 一栏的输入：粘贴的文本、Name=Value 格式的所属网站、是否清空已保存的。
 * 已保存的 Cookie 是凭据，core 不把内容交给页面（和代理密码一样），所以这里只有新粘贴的内容：
 * 保存时合并进已保存的；先点“移除初始 Cookie”再粘贴就是替换。
 */
export type CookieDraft = { text: string; site: string; cleared: boolean }
export const emptyCookieDraft: CookieDraft = { text: '', site: '', cleared: false }

export type CookieParse =
  | { ok: true; value: ParsedFingerprintCookies }
  | { ok: false; error: FingerprintCookieError }
  | null

export const cookieFormatLabels: Record<FingerprintCookieFormat, string> = {
  json: 'JSON',
  netscape: 'Netscape',
  header: 'Name=Value',
}

/** 粘贴的内容解析成什么；没有内容时为 null。 */
export function parseCookieText(text: string, site: string): CookieParse {
  if (!text.trim()) return null
  try {
    return { ok: true, value: parseFingerprintCookies(text, { domain: site }) }
  } catch (error) {
    if (error instanceof FingerprintCookieError) return { ok: false, error }
    throw error
  }
}

export const cookieFormatOf = (text: string) => (text.trim() ? detectFingerprintCookieFormat(text) : undefined)

/** 两份输入各自合法，合并成编辑器里的 JSON 后仍可能超过条数或文本上限。 */
export function previewCookieMerge(base: readonly FingerprintCookie[], added: readonly FingerprintCookie[]) {
  const { cookies, replaced } = mergeFingerprintCookies(base, added)
  const text = JSON.stringify(cookies, null, 2)
  return { text, replaced, parsed: parseCookieText(text, '') }
}

/** 保存时交给 core 的改动；没改时为 undefined。解析出错时编辑器先拦下，不会走到这里。 */
export function cookieChange(draft: CookieDraft, parsed: CookieParse): FingerprintCookieChange | undefined {
  if (parsed?.ok) return { replace: draft.cleared, cookies: parsed.value.cookies }
  return draft.cleared ? { replace: true, cookies: [] } : undefined
}

export const cookiesEdited = (draft: CookieDraft) => draft.cleared || Boolean(draft.text.trim())

/** 域名摘要里列出的个数，多的只写总数。 */
export const COOKIE_DOMAINS_SHOWN = 3
