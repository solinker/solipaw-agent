export const escapeHTML = (value: string) => value.replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)

/**
 * The plain single-column layout every product mail uses: warm light theme, dark theme for clients that support the
 * media query, tables and inline styles for those without modern CSS. `intro` is HTML; every other value is text.
 */
export function emailLayout(input: {
  origin: string
  supportEmail: string
  title: string
  preheader: string
  intro: string
  note: string
  button: { label: string; url: string }
  footer: string
}): string {
  const url = escapeHTML(input.button.url)
  const logo = escapeHTML(new URL('/brand/solipaw/logo.png', input.origin).href)
  const support = escapeHTML(input.supportEmail)
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${escapeHTML(input.title)}</title>
<style>@media(prefers-color-scheme:dark){.mail-surface{background:#181715!important;color:#faf9f5!important}.mail-title{color:#faf9f5!important}.mail-muted{color:#a09d96!important}.mail-link{color:#cc785c!important}.mail-button-cell{background:#cc785c!important}.mail-button{color:#141413!important}.mail-divider{border-color:#393631!important}}</style></head>
<body class="mail-surface" style="margin:0;padding:0;background:#faf9f5;color:#141413;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHTML(input.preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="mail-surface" style="background:#faf9f5;"><tr><td align="center" style="padding:40px 20px;">
<table role="presentation" width="480" cellspacing="0" cellpadding="0" style="width:100%;max-width:480px;"><tr><td>
<p style="margin:0 0 32px;"><a href="${escapeHTML(input.origin)}" class="mail-title" style="font-size:20px;font-weight:600;color:#141413;text-decoration:none;"><img src="${logo}" width="36" height="36" alt="" style="vertical-align:middle;margin-right:6px;border:0;">SoliPaw</a></p>
<h1 class="mail-title" style="margin:0 0 24px;font-size:24px;font-weight:600;line-height:1.5;color:#141413;">${escapeHTML(input.title)}</h1>
<p class="mail-muted" style="margin:0;font-size:14px;line-height:1.8;color:#6c6a64;">${input.intro}</p>
<p class="mail-muted" style="margin:4px 0 22px;font-size:12px;line-height:1.8;color:#6c6a64;">${escapeHTML(input.note)}</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px;"><tr><td bgcolor="#a9583e" class="mail-button-cell" style="background:#a9583e;border-radius:8px;"><a href="${url}" class="mail-button" style="display:inline-block;padding:12px 22px;color:#ffffff;font-size:14px;font-weight:500;line-height:20px;text-decoration:none;">${escapeHTML(input.button.label)}</a></td></tr></table>
</td></tr><tr><td class="mail-divider" style="padding-top:18px;border-top:1px solid #e6dfd8;">
<p class="mail-muted" style="margin:0 0 6px;font-size:12px;line-height:1.8;color:#6c6a64;">按钮无法打开？复制链接到浏览器：</p>
<p style="margin:0 0 12px;font-size:12px;line-height:1.8;word-break:break-all;overflow-wrap:anywhere;"><a href="${url}" class="mail-link" style="color:#a9583e;word-break:break-all;">${url}</a></p>
<p class="mail-muted" style="margin:0 0 12px;font-size:12px;line-height:1.8;color:#6c6a64;">${escapeHTML(input.footer)}</p>
<p class="mail-muted" style="margin:0;font-size:12px;line-height:1.8;color:#6c6a64;">需要帮助？<a href="mailto:${support}" class="mail-link" style="color:#a9583e;">${support}</a><br>若非本人操作，请忽略本邮件。</p>
</td></tr></table></td></tr></table></body></html>`
}

/** UTC deadline shown in mail, e.g. `2026-11-20 08:30 UTC`. */
export const mailDeadline = (date: Date) => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
