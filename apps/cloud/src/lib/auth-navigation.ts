/** 认证页面只允许回到当前站点的账号控制台。 */
export function loginReturnPath(value: unknown): string {
  return typeof value === 'string' && /^\/dashboard#(?:devices|account|license)$/.test(value)
    ? value
    : '/dashboard'
}
