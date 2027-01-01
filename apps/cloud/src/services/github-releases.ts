/** Bound the decoded body even when GitHub redirects to a chunked or compressed asset. */
export async function readReleaseJson(
  url: string,
  limit: number,
  request = fetch
): Promise<unknown> {
  const response = await request(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(5_000),
    headers: { 'User-Agent': 'SoliPaw-Cloud' },
  })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw Object.assign(new Error('无法获取发布信息'), { statusCode: response.status })
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new Error('发布信息超出大小限制')
      chunks.push(value)
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)))
  } finally {
    await reader.cancel().catch(() => {})
  }
}
