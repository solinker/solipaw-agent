import type { IncomingMessage } from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import { openProxyTunnel, type ExitProxy } from '@solipaw/engine'

/**
 * 从 Chrome 应用商店下载扩展：用户粘贴扩展页面链接或扩展 ID，
 * core 按 Chrome 自己的更新接口取 .crx（`clients2.google.com/service/update2/crx`，会跳转到 googleusercontent 的下载地址），
 * 再按本机 .crx 一样解析。可以经代理（配置的代理）下载：国内直连多半连不上。
 */

/** 新旧两种商店页面：`chromewebstore.google.com/detail/<名字>/<id>`、`chrome.google.com/webstore/detail/<名字>/<id>`。 */
const STORE_HOSTS = new Set(['chromewebstore.google.com', 'chrome.google.com'])
const EXTENSION_ID = /^[a-p]{32}$/

/** 链接或 ID 里的扩展 ID；不是商店的扩展链接时为空。 */
export function webStoreId(input: string): string | null {
  const text = input.trim()
  if (EXTENSION_ID.test(text)) return text
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (!STORE_HOSTS.has(url.hostname)) return null
  return url.pathname.split('/').find((part) => EXTENSION_ID.test(part)) ?? null
}

/** 下载地址：`prodversion` 是声称的浏览器版本，商店按它挑兼容的扩展版本。 */
export function webStoreCrxUrl(id: string, chromeVersion: string) {
  const query = new URLSearchParams({
    response: 'redirect', prodversion: chromeVersion, acceptformat: 'crx2,crx3', x: `id=${id}&installsource=ondemand&uc`,
  })
  return `https://clients2.google.com/service/update2/crx?${query}`
}

export type WebStoreOptions = {
  /** 声称的浏览器版本，如 `156.0.0.0`。 */
  chromeVersion: string
  proxy?: ExitProxy | undefined
  timeoutMs?: number
}

/** 下载商店里这个扩展的 .crx。出错时报给用户看的话。 */
export async function downloadWebStoreCrx(id: string, options: WebStoreOptions & { maxBytes: number }): Promise<Buffer> {
  const timeout = options.timeoutMs ?? (options.proxy ? 60_000 : 30_000)
  let url = new URL(webStoreCrxUrl(id, options.chromeVersion))
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    const response = await request(url, options.proxy, timeout).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`无法访问 Chrome 应用商店（${reason}），请检查网络${options.proxy ? '或配置的代理后重试' : '，或为配置设置代理后重试'}`)
    })
    const status = response.statusCode ?? 0
    if (status >= 300 && status < 400 && response.headers.location) {
      response.resume()
      url = new URL(response.headers.location, url)
      if (url.protocol !== 'https:') throw new Error('Chrome 应用商店返回了不安全的下载地址')
      continue
    }
    if (status === 204 || status === 404) {
      response.resume()
      throw new Error('应用商店中没有此扩展，或此扩展不支持当前浏览器版本')
    }
    if (status !== 200) {
      response.resume()
      throw new Error(`Chrome 应用商店返回状态 ${status}`)
    }
    const body = await readBody(response, options.maxBytes, timeout)
    if (!body.length) throw new Error('应用商店中没有此扩展，或此扩展不支持当前浏览器版本')
    return body
  }
  throw new Error('Chrome 应用商店跳转次数过多')
}

async function request(url: URL, proxy: ExitProxy | undefined, timeout: number): Promise<IncomingMessage> {
  const port = Number(url.port) || 443
  // 经代理时先开到目标的隧道，再在上面握目标的 TLS；没有代理时直连。
  const tunnel = proxy ? await openProxyTunnel(proxy, url.hostname, port, timeout) : undefined
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: url.hostname, port, path: `${url.pathname}${url.search}`, method: 'GET',
      headers: { 'user-agent': `Mozilla/5.0 Chrome`, accept: '*/*' },
      ...(tunnel && { createConnection: () => tls.connect({ socket: tunnel, servername: url.hostname }) }),
    })
    req.setTimeout(timeout, () => req.destroy(new Error('连接超时')))
    req.once('response', resolve)
    req.once('error', (error) => {
      tunnel?.destroy()
      reject(error)
    })
    req.end()
  })
}

function readBody(response: IncomingMessage, maxBytes: number, timeout: number) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const timer = setTimeout(() => response.destroy(new Error('下载超时')), timeout * 4)
    response.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) response.destroy(new Error('扩展过大'))
      else chunks.push(chunk)
    })
    response.once('error', (error) => {
      clearTimeout(timer)
      reject(new Error(`下载扩展失败（${error.message}）`))
    })
    response.once('end', () => {
      clearTimeout(timer)
      resolve(Buffer.concat(chunks))
    })
  })
}
