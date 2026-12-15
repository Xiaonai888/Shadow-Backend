const MAX_TOKEN_BYTES = 4096
const MAX_TTL_MS = 120_000
const AAD = new TextEncoder().encode('shadow-private-pdf-download-v1')

function decodeBase64Url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid token')
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
}

async function decryptGrant(token, secret, now = Date.now()) {
  if (!/^[a-f0-9]{64}$/i.test(secret || '') || typeof token !== 'string' || token.length > MAX_TOKEN_BYTES) throw new Error('Invalid token')
  const parts = token.split('.')
  if (parts.length !== 2) throw new Error('Invalid token')
  const iv = decodeBase64Url(parts[0]), encrypted = decodeBase64Url(parts[1])
  if (iv.length !== 12 || encrypted.length <= 16) throw new Error('Invalid token')
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(secret.match(/../g), x => parseInt(x, 16)), 'AES-GCM', false, ['decrypt'])
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: AAD, tagLength: 128 }, key, encrypted)
  const grant = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
  if (grant?.v !== 1 || !Number.isSafeInteger(grant.exp) || grant.exp <= now || grant.exp > now + MAX_TTL_MS + 10_000 || typeof grant.key !== 'string' || !/^author-private-pdfs\/[^/]+\/.+/.test(grant.key) || /[\u0000-\u001f\u007f]/.test(grant.key) || new TextEncoder().encode(grant.key).length > 1024 || !Number.isSafeInteger(grant.pdfVersion) || grant.pdfVersion < 0) throw new Error('Invalid token')
  return grant
}

async function readToken(request) {
  if (!request.body || Number(request.headers.get('content-length') || 0) > MAX_TOKEN_BYTES) throw new Error('Invalid token')
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let token = '', size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_TOKEN_BYTES) { await reader.cancel(); throw new Error('Invalid token') }
      token += decoder.decode(value, { stream: true })
    }
    return token + decoder.decode()
  } finally { reader.releaseLock() }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('origin') || ''
    const allowed = String(env.PDF_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
    const cors = origin && allowed.includes(origin)
    const headers = new Headers({ 'Cache-Control': 'private, no-store, no-cache, must-revalidate', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Origin' })
    if (cors) {
      headers.set('Access-Control-Allow-Origin', origin)
      headers.set('Access-Control-Expose-Headers', 'X-Shadow-Pdf-Version, Content-Length')
    }
    const error = (status, message) => new Response(message, { status, headers })
    const url = new URL(request.url)
    if (url.pathname !== '/pdf' || url.search) return error(404, 'Not found')
    if (!cors) return error(403, 'Origin denied')
    if (request.method === 'OPTIONS') {
      if (request.headers.get('access-control-request-method') !== 'POST') return error(405, 'Method not allowed')
      headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
      headers.set('Access-Control-Allow-Headers', 'Content-Type')
      return new Response(null, { status: 204, headers })
    }
    if (request.method !== 'POST') return error(405, 'Method not allowed')
    if (!/^text\/plain(?:;|$)/i.test(request.headers.get('content-type') || '')) return error(415, 'Invalid request')
    if (!env.PRIVATE_PDF_BUCKET || !/^[a-f0-9]{64}$/i.test(env.SHADOW_PDF_DIRECT_TOKEN_KEY || '')) return error(503, 'PDF service unavailable')
    let grant
    try { grant = await decryptGrant(await readToken(request), env.SHADOW_PDF_DIRECT_TOKEN_KEY) }
    catch { return error(403, 'Download authorization invalid or expired') }
    try {
      const object = await env.PRIVATE_PDF_BUCKET.get(grant.key)
      if (!object || !object.body || !Number.isSafeInteger(object.size) || object.size < 1) return error(404, 'PDF unavailable')
      headers.set('Content-Type', 'application/pdf')
      headers.set('Content-Length', String(object.size))
      if (grant.pdfVersion > 0) headers.set('X-Shadow-Pdf-Version', String(grant.pdfVersion))
      return new Response(object.body, { status: 200, headers })
    } catch { return error(503, 'PDF service unavailable') }
  },
}
