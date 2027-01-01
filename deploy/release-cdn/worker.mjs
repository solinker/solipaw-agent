/* global Response, crypto, TextEncoder, atob */
const bytes = base64 => Uint8Array.from(atob(base64), char => char.charCodeAt(0))
const reject = (status, headers = {}) => new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...headers } })

export default {
  async fetch(request, env) {
    if (!['GET', 'HEAD'].includes(request.method)) return reject(405)
    const url = new URL(request.url)
    const signature = url.searchParams.get('sig')
    if (!signature || !/^[\w-]{86}$/.test(signature) || url.search !== '?sig=' + signature) return reject(403)
    let path
    try {
      path = decodeURIComponent(url.pathname)
    } catch {
      return reject(400)
    }
    const grant = /^(\/v1\/(\d{10})\/([a-f0-9]{64})\/((?:desktop\/artifacts|browser)\/.+))$/.exec(path)
    if (!grant) return reject(403)
    const [, message, expires, digest, key] = grant
    const remaining = () => Number(expires) - Math.ceil(Date.now() / 1000)
    if (remaining() <= 0) return reject(403)
    const publicKey = await crypto.subtle.importKey('spki', bytes(env.PUBLIC_KEY), 'Ed25519', false, ['verify'])
    const sig = bytes(signature.replaceAll('-', '+').replaceAll('_', '/'))
    if (!await crypto.subtle.verify('Ed25519', publicKey, sig, new TextEncoder().encode(message))) return reject(403)

    const range = request.method === 'GET' && request.headers.get('Range')
    if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return reject(416)
    let file
    try {
      file = request.method === 'HEAD' ? await env.RELEASES.head(key)
        : await env.RELEASES.get(key, range ? { range: request.headers } : {})
    } catch (error) {
      if (range && error.message.endsWith('(10039)')) {
        const meta = await env.RELEASES.head(key)
        if (meta) return reject(416, { 'Content-Range': 'bytes */' + meta.size })
      }
      return reject(503)
    }
    if (!file || file.customMetadata?.sha256 !== digest || remaining() <= 0) {
      await file?.body?.cancel()
      return reject(404)
    }
    const ttl = remaining() - 30
    const headers = {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(key.split('/').pop()),
      'X-Release-Sha256': digest,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(file.size),
      'Cache-Control': ttl > 0 ? 'public, max-age=' + ttl + ', no-transform' : 'no-store',
      ETag: file.httpEtag,
    }
    if (range) {
      const { offset, length } = file.range
      headers['Content-Range'] = `bytes ${offset}-${offset + length - 1}/${file.size}`
      headers['Content-Length'] = String(length)
    }
    return new Response(file.body ?? null, { status: range ? 206 : 200, headers })
  },
}
