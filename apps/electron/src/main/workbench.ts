import { net, protocol, session } from 'electron'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { type PageLocation, LOCAL_ORIGIN } from './security'

/** 与系统级 solipaw:// 授权回调分开。仅在工作台分区提供本地构建资源。 */
export function registerRendererScheme() {
  protocol.registerSchemesAsPrivileged([{
    scheme: 'solipaw-app', privileges: { standard: true, secure: true, supportFetchAPI: true },
  }])
}

export function serveRenderer(partition: string) {
  const root = path.resolve(__dirname, '../renderer')
  session.fromPartition(partition).protocol.handle('solipaw-app', (request) => {
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.host !== 'workbench' || url.username || url.password)
      return new Response(null, { status: 403 })
    let name: string
    try { name = decodeURIComponent(url.pathname).slice(1) } catch { return new Response(null, { status: 400 }) }
    if (name !== 'index.html' && !/^(?:assets|themes|brand)\/[\w.\-/]+$/.test(name)) return new Response(null, { status: 404 })
    const file = path.resolve(root, name)
    if (!file.startsWith(root + path.sep) || name.split('/').includes('..')) return new Response(null, { status: 403 })
    return net.fetch(pathToFileURL(file).href)
  })
}

export function workbenchURL(location: PageLocation, route: string) {
  const url = new URL(location.devServer ?? LOCAL_ORIGIN + '/index.html')
  url.hash = route
  return url.href
}
