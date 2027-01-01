const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** 服务器地址只取 origin。生产包必须是 HTTPS；只有开发模式允许本机 HTTP。 */
export function parseServerOrigin(value: string | undefined, packaged: boolean): URL {
  if (!value) throw new Error('未配置服务器地址（SOLIPAW_WEB_URL）')
  const url = new URL(value)
  const localHttp = !packaged && url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)
  if (url.username || url.password || (url.protocol !== 'https:' && !localHttp))
    throw new Error('服务器必须使用 HTTPS；仅开发模式允许本机 HTTP')
  return new URL(url.origin)
}

export const LOCAL_ORIGIN = 'solipaw-app://workbench'

export interface PageLocation {
  server: URL
  devServer?: string | undefined
}

const parse = (value: string) => {
  try {
    const url = new URL(value)
    return url.username || url.password ? null : url
  } catch {
    return null
  }
}

// Node 对自定义协议返回不透明 origin，逐项检查协议、主机和入口文件。
export function isAppPage(value: string, location: PageLocation) {
  const url = parse(value)
  if (!url) return false
  if (location.devServer) {
    const dev = new URL(location.devServer)
    return url.origin === dev.origin && (url.pathname === dev.pathname || url.pathname === '/index.html')
  }
  return url.protocol === 'solipaw-app:' && url.host === 'workbench' && url.pathname === '/index.html'
}

export function isWorkbenchPage(value: string, location: PageLocation) {
  return isAppPage(value, location) && !new URL(value).searchParams.has('startup')
}

export function isSplashPage(value: string, location: PageLocation) {
  return isAppPage(value, location) && new URL(value).searchParams.get('startup') === '1'
}

export function corePortTarget(value: string, location: PageLocation): string | null {
  if (!isWorkbenchPage(value, location)) return null
  return location.devServer ? new URL(location.devServer).origin : LOCAL_ORIGIN
}

/** 外部链接只交给系统浏览器打开 HTTPS 地址（以及开发模式下的本机服务器）。 */
export function canOpenExternal(value: string, server: URL): boolean {
  const url = parse(value)
  return Boolean(url && (url.protocol === 'https:' || url.origin === server.origin))
}

/** core 请求打开的外部页面：只放行服务器的 OAuth 授权与桌面端登录的批准入口。 */
export function isAuthPage(value: string, server: URL): boolean {
  const url = parse(value)
  return Boolean(url && url.origin === server.origin &&
    ['/api/account/google/authorize', '/api/account/github/authorize', '/api/account/desktop-login/approve', '/auth/desktop/verify'].includes(url.pathname))
}

/** 页面只需要剪贴板写入；摄像头、麦克风、通知、定位等权限一律拒绝。 */
export function canGrantPermission(
  permission: string,
  details: { requestingUrl?: string; isMainFrame?: boolean },
  location: PageLocation
): boolean {
  return (
    permission === 'clipboard-sanitized-write' &&
    details.isMainFrame === true &&
    Boolean(details.requestingUrl && isAppPage(details.requestingUrl, location))
  )
}

/** Only Core can open the fixed PKCE authorization page. The callback never points to a remote origin. */
export function isOpenRouterAuthorization(value: string) {
  const url = parse(value)
  if (!url || url.origin !== 'https://openrouter.ai' || url.pathname !== '/auth' || url.hash) return false
  const params = url.searchParams
  const callback = params.get('callback_url') ?? ''
  return params.size === 3 && params.get('code_challenge_method') === 'S256' &&
    /^[A-Za-z0-9_-]{43}$/.test(params.get('code_challenge') ?? '') &&
    /^http:\/\/localhost:[1-9]\d{3,4}\/authorize\/[a-f0-9]{64}$/.test(callback) && !!URL.parse(callback)
}
