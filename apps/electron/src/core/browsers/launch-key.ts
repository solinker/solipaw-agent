import { browserKeyRequest, browserKeyResponse, type BrowserKeyRequest } from '@solipaw/api'
import type { FetchLike } from '../sync/server-client'

/** The native client owns acquire/renew/release. Do not reserve a second slot in Core.
 * In development the Key issuer and the Dev kernel's lease server must use the same loopback origin. */
export function launchKeyClient(origin: string, development: boolean, fetch: FetchLike) {
  const url = new URL('/api/browser/key', origin)
  const dev = development && ['http:', 'https:'].includes(url.protocol) &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  return async (input: BrowserKeyRequest, token?: string) => {
    if (url.username || url.password || (!dev && url.origin !== 'https://solipaw.com'))
      throw new Error('当前内核的并发授权服务与客户端地址不匹配')
    const request = browserKeyRequest.safeParse(input)
    if (!request.success) throw new Error('无法确认当前设备或配置，未申请浏览器授权')
    const response = await fetch(url.href, {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(request.data), signal: AbortSignal.timeout(8000),
    }).catch(() => { throw new Error('无法连接浏览器授权服务，请检查网络后重试') })
    if (response.status === 401 || response.status === 403) throw new Error('浏览器授权已失效，请检查账号或联系管理员')
    if (response.status === 429) throw new Error('设备授权请求过于频繁，请稍后再试')
    if (!response.ok) throw new Error('浏览器授权服务暂不可用，请稍后再试')
    const result = browserKeyResponse.safeParse(await response.json().catch(() => null))
    if (!result.success) throw new Error('浏览器授权服务返回的数据无效')
    const { key, devPublicKey } = result.data
    if (!dev) {
      if (devPublicKey !== undefined) throw new Error('正式授权服务不能提供开发验签公钥')
      return { key }
    }
    if (!devPublicKey) throw new Error('本机开发授权服务缺少验签公钥')
    const https = url.protocol === 'https:'
    return { key, loopback: { https, port: url.port || (https ? '443' : '80'), publicKey: devPublicKey } }
  }
}
