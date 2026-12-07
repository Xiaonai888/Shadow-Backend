// Fixed provider endpoints; credentials are server-side only. Never return raw errors or bodies.
const origins = Object.freeze({ cloudflare: 'https://api.cloudflare.com/client/v4', vercel: 'https://api.vercel.com', render: 'https://api.render.com/v1' })
export const unavailable = (code, extra = {}) => ({ status: 'UNKNOWN', code, ...extra })
export const observed = data => ({ status: 'HEALTHY', code: 'OBSERVED', data })
export const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
export const safeText = (value, max = 200) => typeof value === 'string' && value.length <= max && !/[\x00-\x1f\x7f]/.test(value) ? value : null

async function boundedJson(response) {
  if (!response.body) throw new Error('empty')
  const reader = response.body.getReader()
  const chunks = []; let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 512 * 1024) throw new Error('large')
      chunks.push(Buffer.from(value))
    }
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8'))
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}

export async function providerGet(provider, path, { token, query = {}, fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  if (!token || typeof token !== 'string') return unavailable('NOT_CONFIGURED')
  if (!Object.hasOwn(origins, provider) || typeof path !== 'string' || !/^\/[a-zA-Z0-9_/-]+$/.test(path) || path.includes('//')) return unavailable('INVALID_ENDPOINT')
  const url = new URL(origins[provider] + path)
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
  const signal = AbortSignal.timeout(Math.min(10000, Math.max(100, Number(timeoutMs) || 8000)))
  try {
    const response = await fetchImpl(url.href, { method: 'GET', redirect: 'manual', signal, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Cache-Control': 'no-cache' } })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      const code = [401,403].includes(response.status) ? 'PROVIDER_ACCESS_DENIED' : response.status === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_HTTP_ERROR'
      return unavailable(code, { http_status: response.status })
    }
    try { return observed(await boundedJson(response)) } catch { return unavailable(signal.aborted ? 'PROVIDER_TIMEOUT' : 'INVALID_PROVIDER_RESPONSE') }
  } catch { return unavailable(signal.aborted ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK_ERROR') }
}
