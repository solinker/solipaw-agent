const hidden = '[已隐藏]'

function diagnosticText(value: string): string {
  if (value.length > 32_000) return '[更新诊断信息过长，已省略]'
  let text = value
  for (let round = 0; round < 8; round++) {
    // Remove the whole query before decoding: encoded filenames and query values can contain spaces.
    text = text.replace(/%(?:25)*3f/gi, '?').replace(/\?[^\r\n"'<>]*/g, `?${hidden}`)
      .replace(/(https?:\/\/)[^/\s"'<>]*@/gi, `$1${hidden}@`)
    const decoded = text.replace(/(?:%[a-f0-9]{2})+/gi, (encoded) => {
      try { return decodeURIComponent(encoded) } catch { return encoded }
    })
    if (decoded === text) {
      return text.split(/\r?\n/).map((line) =>
        /\b(?:authorization|proxy-authorization|cookie|x-[a-z]+-security-token)\b|\b(?:q|x-amz)-[a-z-]+\s*["']?\s*[:=]/i.test(line)
          ? '[更新请求凭据已隐藏]' : line
      ).join('\n')
    }
    text = decoded
  }
  return '[更新诊断编码信息已省略]'
}

/** Never pass raw errors or request objects to logger implementations or the renderer. */
export function updateDiagnostic(value: unknown): string {
  const seen = new WeakSet<object>()
  let remaining = 200
  function clean(item: unknown, depth: number): unknown {
    if (--remaining < 0 || depth > 6) return '[更新诊断信息已省略]'
    if (typeof item === 'string') return diagnosticText(item)
    if (item == null || typeof item === 'number' || typeof item === 'boolean') return item
    if (typeof item !== 'object') return `[${typeof item}]`
    if (item instanceof URL) return diagnosticText(URL.prototype.toString.call(item))
    if (seen.has(item)) return '[循环引用]'
    seen.add(item)
    if (Array.isArray(item)) return item.slice(0, 50).map((entry) => clean(entry, depth + 1))
    const result: Record<string, unknown> = {}
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(item)).slice(0, 50)) {
      const normalized = key.replace(/[^a-z0-9]/gi, '').toLowerCase()
      result[diagnosticText(key)] = /^(?:headers?|rawheaders|auth|authorization|proxyauthorization|cookies?|qs|query|querystring)$/.test(normalized) ||
        /secret|token|password|signature/.test(normalized) || /^(?:q|x-amz)-/i.test(key)
        ? hidden
        : 'value' in descriptor ? clean(descriptor.value, depth + 1) : '[未读取属性]'
    }
    return result
  }
  try {
    const result = clean(value, 0)
    return typeof result === 'string' ? result : JSON.stringify(result) ?? '更新失败'
  } catch {
    return '更新诊断信息不可用'
  }
}
